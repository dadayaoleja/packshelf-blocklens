'use strict';

function textureParts(path) {
  const match = /^(assets\/([a-z0-9_.-]+)\/textures\/)((?:[^/]+\/)*)([^/]+)\.([a-z0-9]+)$/i.exec(path);
  if (!match || !/^(?:png|jpe?g|gif|webp)$/i.test(match[5])) return null;
  const [,root,namespace,folder,stem,extension] = match;
  return {root,namespace,folder,stem,extension};
}

function texturePath(path, stem) {
  const parts = textureParts(path);
  if (!parts || (!/^[a-z0-9_.-]+$/.test(stem) || stem === '.' || stem === '..') || stem.length > 160) {
    throw Error('Допустимы строчные латинские буквы, цифры, точка, дефис и подчёркивание.');
  }
  return parts.root + parts.folder + stem + '.' + parts.extension;
}

function checkTextureMoves(archive, moves) {
  const sources = new Set(moves.keys());
  const targets = new Set();
  for (const [from,to] of moves) {
    if (!archive.file(from)) throw Error('Текстура отсутствует: '+from);
    if (targets.has(to) || (archive.file(to) && !sources.has(to)) ||
        (archive.file(to+'.mcmeta') && !sources.has(to))) {
      throw Error('Такое имя уже используется: '+to);
    }
    targets.add(to);
  }
}

function removeArchiveFile(archive,path) {
  archive.remove(path);
  if (textureParts(path)) archive.remove(path+'.mcmeta');
}

async function applyTextureMoves(archive,moves) {
  if (!moves.size) return;
  checkTextureMoves(archive,moves);
  const known = new Map();
  const staged = [];
  for (const [source,destination] of moves) {
    const from = textureParts(source), to = textureParts(destination);
    const oldId = from.folder+from.stem, newId = to.folder+to.stem;
    const oldExt = oldId+'.'+from.extension, newExt = newId+'.'+to.extension;
    for (const [a,b] of [[oldId,newId],[oldExt,newExt],['textures/'+oldExt,'textures/'+newExt]]) {
      known.set(from.namespace+':'+a,to.namespace+':'+b);
    }
    known.set(source,destination);
    const entry = archive.file(source);
    staged.push([destination,entry._data,{date:entry.date,comment:entry.comment}]);
    const metadata = archive.file(source+'.mcmeta');
    if (metadata) staged.push([destination+'.mcmeta',metadata._data,{date:metadata.date,comment:metadata.comment}]);
  }

  function replaceReference(value,namespace) {
    if (typeof value !== 'string' || value.startsWith('#')) return value;
    if (known.has(value)) return known.get(value);
    if (value.includes(':')) return value;
    const id = known.get('minecraft:'+value);
    const local = known.get(namespace+':'+value);
    return (id ?? local)?.split(':')[1] ?? value;
  }
  function visit(value,namespace,textureContext) {
    if (typeof value === 'string') return textureContext ? replaceReference(value,namespace) : value;
    if (Array.isArray(value)) return value.map(item=>visit(item,namespace,textureContext));
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        const textureKey = /^(?:textures?|sprite|particle|resource|file|texture_path)$/i.test(key);
        value[key] = visit(value[key],namespace,textureContext || textureKey);
      }
    }
    return value;
  }
  const configs = archive.file(/^assets\/[^/]+\/(?:models|items|atlases|font|equipment)\/.+\.json$/i);
  const updates = [];
  for (const entry of configs) {
    if (entry._data.uncompressedSize > 2*1048576) continue;
    try {
      const value = JSON.parse((await entry.async('string')).replace(/^\uFEFF/,''));
      const before = JSON.stringify(value);
      const after = JSON.stringify(visit(value,entry.name.split('/')[1],false));
      if (before !== after) updates.push([entry.name,after,{date:entry.date,comment:entry.comment}]);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  for (const [from] of moves) removeArchiveFile(archive,from);
  for (const [path,data,options] of [...staged,...updates]) archive.file(path,data,options);
}
