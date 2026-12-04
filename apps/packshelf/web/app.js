'use strict';
const $ = id => document.getElementById(id);
const node = (tag, value, cls) => {
  const el = document.createElement(tag);
  if (value !== undefined) el.textContent = value;
  if (cls) el.className = cls;
  return el;
};
const packs = window.packCatalog;
window.packData = Object.create(null);
const types = {all:'Все', image:'Текстуры', model:'Модели', audio:'Звуки', text:'Конфиги', other:'Прочее'};
const imageTypes = {png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp'};
const audioTypes = {ogg:'audio/ogg', wav:'audio/wav', mp3:'audio/mpeg', flac:'audio/flac'};
const textTypes = new Set(['json','mcmeta','txt','md','properties','lang','fsh','vsh','glsl','yml','yaml','material']);
const sizeFormat = new Intl.NumberFormat('ru',{maximumFractionDigits:1});
const countFormat = new Intl.NumberFormat('ru');
const size = n => n >= 1048576 ? sizeFormat.format(n/1048576)+' МБ' : n >= 1024 ? sizeFormat.format(n/1024)+' КБ' : n+' Б';
const title = name => name.replace(/\.zip$/i,'');
const collator = new Intl.Collator('en',{numeric:true});
const plain = v => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(plain).join('') :
  v && typeof v === 'object' ? (v.text || v.translate || '') + plain(v.extra) : '').replace(/§[\da-fk-orx]/gi,'');
const pageSize = 72;
let active, zip, meta, files = [], byPath = new Map(), category = 'all', page = 0, selection = 0, previewId = 0;
let dragged, fileSearchTimer, fileMatches;
let layout = {order:[],changes:{}};
try {
  const saved = JSON.parse(localStorage.getItem('packshelf-layout-v1'));
  if (Array.isArray(saved?.order) && saved.changes) layout = saved;
} catch {}
const keyOf = pack => pack.importId ? 'import:' + pack.importId : 'catalog:' + pack.id;
const packName = pack => layout.changes[keyOf(pack)]?.name || title(pack.name);
const removed = pack => Boolean(layout.changes[keyOf(pack)]?.removed);
const editsOf = pack => layout.changes[keyOf(pack)]?.files ?? {moves:[],removed:[]};
let changingFiles = false;
function basePath(edits,path) {
  if (path.endsWith('.mcmeta')) {
    const texture = path.slice(0,-7);
    if (textureParts(texture)) return basePath(edits,texture)+'.mcmeta';
  }
  return edits.moves.find(([,current]) => current === path)?.[0] ?? path;
}
function orderedPacks() {
  const byKey = new Map(packs.map(pack => [keyOf(pack),pack]));
  const ordered = [];
  for (const key of layout.order) {
    if (!byKey.has(key)) continue;
    ordered.push(byKey.get(key));
    byKey.delete(key);
  }
  return ordered.concat([...byKey.values()]);
}
function saveLayout(order, changes) {
  try {
    localStorage.setItem('packshelf-layout-v1',JSON.stringify({order,changes}));
    layout = {order,changes};
    return true;
  } catch (error) {
    const status = $('textureEditor').open ? $('textureStatus') : $('status');
    status.textContent = 'Не удалось сохранить библиотеку. ' + error.message;
    return false;
  }
}
function changePack(pack, patch) {
  const key = keyOf(pack);
  return saveLayout(layout.order,{...layout.changes,[key]:{...layout.changes[key],...patch}});
}
function movePack(pack,target) {
  if (!target || target === pack) return false;
  const order = orderedPacks();
  const index = order.indexOf(target);
  order.splice(order.indexOf(pack),1);
  order.splice(index,0,pack);
  if (!saveLayout(order.map(keyOf),layout.changes)) return false;
  renderPacks();
  return true;
}
let thumbObserver;
let thumbnailRender;
const modelThumbnails = new Map();
let modelRender, vanillaArchive;
const galleryUrls = new Set();
const previewUrls = new Set();
const pendingArchives = new Map();
const storage = new Promise((resolve,reject) => {
  const request = indexedDB.open('PackShelf',1);
  request.onupgradeneeded = () => request.result.createObjectStore('imports',{keyPath:'importId'});
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function describe(entry) {
  const path = entry.name;
  const segments = path.split('/');
  const name = segments.at(-1);
  const ext = name.split('.').at(-1).toLowerCase();
  const namespace = segments[0] === 'assets' ? segments[1] : '';
  const type = Object.hasOwn(imageTypes,ext) ? 'image' : Object.hasOwn(audioTypes,ext) ? 'audio' :
    ext === 'json' && namespace && ['models','items'].includes(segments[2]) ? 'model' :
    textTypes.has(ext) ? 'text' : 'other';
  return {entry,path,name,ext,namespace,type,bytes:entry._data.uncompressedSize};
}

function trashButton(label,action,className = '') {
  const button = node('button',undefined,'trash-action '+className);
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label',label);
  const icon = node('span',undefined,'trash-icon');
  icon.setAttribute('aria-hidden','true');
  button.append(icon);
  button.onclick = action;
  return button;
}
function renderPacks() {
  const list = $('packList');
  const query = $('packSearch').value.trim().toLowerCase();
  const source = orderedPacks().filter(pack => !removed(pack));
  const filtered = source.filter(p => [packName(p),p.name,p.desc,...p.aliases].some(value => value.toLowerCase().includes(query)));
  $('packCount').textContent = query ? filtered.length+' / '+source.length : source.length;
  list.replaceChildren();
  for (const pack of filtered) {
    const row = node('button',undefined,'pack');
    row.setAttribute('aria-current',String(active === pack));
    row.title = packName(pack)+' — '+pack.name;
    row.dataset.key = keyOf(pack);
    row.draggable = true;
    const icon = pack.icon ? node('img') : node('span','◈','fallback');
    if (pack.icon) { icon.src = pack.icon; icon.alt = ''; icon.loading = 'lazy'; }
    const label = node('span',undefined,'pack-text');
    label.append(node('strong',packName(pack)),node('small',countFormat.format(pack.files)+' файлов · '+size(pack.bytes)));
    row.append(icon,label);
    row.addEventListener('click',() => {if (active !== pack) openPack(pack,true);});
    row.ondragstart = event => {
      dragged = pack;
      event.dataTransfer.setData('application/x-packshelf-order',keyOf(pack));
      event.dataTransfer.effectAllowed = 'move';
    };
    row.ondragover = event => {
      if (!dragged || dragged === pack) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      row.classList.add('drag-target');
    };
    row.ondragleave = () => row.classList.remove('drag-target');
    row.ondrop = event => {
      if (!dragged) return;
      event.preventDefault();
      movePack(dragged,pack);
      dragged = undefined;
    };
    row.ondragend = () => {dragged = undefined;row.classList.remove('drag-target');};
    const wrapper = node('div',undefined,'pack-row');
    wrapper.append(row,trashButton('Удалить пак '+packName(pack),event => removePack(pack,event.currentTarget)));
    list.append(wrapper);
  }
  if (!filtered.length) list.append(node('p','Паки не найдены','empty'));
}

async function getBytes(pack) {
  if (pack.input) return pack.input;
  if (location.hostname === 'packshelf.localhost') {
    const response = await fetch('/packs/'+encodeURIComponent(pack.id)+'.zip');
    if (!response.ok) throw Error('Архив не найден в папке packs.');
    return new Uint8Array(await response.arrayBuffer());
  }
  if (!pendingArchives.has(pack.id)) {
    const pending = new Promise((resolve,reject) => {
      const script = node('script');
      script.src = 'packs/'+pack.id+'.js';
      script.onload = () => {
        script.remove();
        const encoded = window.packData[pack.id];
        delete window.packData[pack.id];
        if (!encoded) { reject(new Error('Архив пака пуст.')); return; }
        try {
          resolve(Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded) : Uint8Array.from(atob(encoded), char => char.charCodeAt(0)));
        } catch (error) { reject(error); }
      };
      script.onerror = () => { script.remove(); reject(new Error('Файл пака отсутствует в папке packs.')); };
      document.head.append(script);
    }).finally(() => pendingArchives.delete(pack.id));
    pendingArchives.set(pack.id,pending);
  }
  return pendingArchives.get(pack.id);
}

function release(urls) {
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
}
function cleanGallery() {
  thumbObserver?.disconnect();
  thumbnailRender?.abort();
  release(galleryUrls);
  $('gallery').replaceChildren();
}
function download(data, name) {
  const url = URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
  const a = node('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url),10000);
}

async function openPack(pack, focus) {
  const request = ++selection;
  if ($('textureEditor').open) $('textureEditor').close();
  if ($('preview').open) $('preview').close();
  if (active !== pack) modelThumbnails.clear();
  active = pack;
  fileMatches = undefined;
  clearTimeout(fileSearchTimer);
  zip = null;
  cleanGallery();
  for (const row of $('packList').querySelectorAll('[data-key]')) {
    row.setAttribute('aria-current',String(row.dataset.key === keyOf(pack)));
  }
  closePackEditor();
  $('emptyPackTitle').hidden = true;
  $('name').hidden = false;
  if (focus) $('packList').querySelector('[aria-current="true"]')?.focus({preventScroll:true});
  $('name').textContent = packName(pack);
  $('description').textContent = plain(JSON.parse(pack.desc));
  $('cover').hidden = !pack.icon;
  if (pack.icon) $('cover').src = pack.icon;
  $('meta').textContent = size(pack.bytes);
  $('toolbar').hidden = $('pages').hidden = $('download').hidden = true;
  $('status').textContent = 'Открываю архив…';
  try {
    const bytes = await getBytes(pack);
    if (request !== selection) return;
    const loaded = await JSZip.loadAsync(bytes);
    if (request !== selection) return;
    const edits = editsOf(pack);
    for (const path of edits.removed) removeArchiveFile(loaded,path);
    await applyTextureMoves(loaded,new Map(edits.moves));
    if (request !== selection) return;
    const info = JSON.parse((await loaded.file('pack.mcmeta').async('string')).replace(/^\uFEFF/,''));
    if (request !== selection) return;
    zip = loaded;
    meta = info.pack;
    files = Object.values(zip.files).filter(entry => !entry.dir).map(describe).sort((a,b) => collator.compare(a.path,b.path));
    byPath = new Map(files.map(file => [file.path,file]));
    const namespaces = [...new Set(files.map(f => f.namespace).filter(Boolean))];
    $('namespace').replaceChildren(new Option('Все пространства имён',''),...namespaces.map(ns => new Option(ns,ns)));
    $('fileSearch').value = '';
    category = files.some(f => f.type === 'image' && f.path !== 'pack.png') ? 'image' : 'all';
    page = 0;
    const format = meta.pack_format ?? (meta.min_format ? JSON.stringify(meta.min_format)+'–'+JSON.stringify(meta.max_format ?? meta.min_format) : null);
    $('meta').textContent = [countFormat.format(files.length)+' файлов',size(pack.bytes),format === null ? '' : 'формат '+format].filter(Boolean).join('  ·  ');
    $('toolbar').hidden = $('download').hidden = false;
    $('download').onclick = async () => {
      if (changingFiles) return;
      const name = packName(pack)+'.zip';
      const changes = editsOf(pack);
      if (!changes.moves.length && !changes.removed.length) {download(bytes,name);return;}
      const archive = zip;
      const button = $('download');
      button.disabled = true;
      try { download(await archive.generateAsync({type:'blob',compression:'DEFLATE'}),name); }
      catch (error) { $('status').textContent = 'Не удалось сохранить ZIP. '+error.message; }
      finally {button.disabled = false;}
    };
    $('status').textContent = '';
    renderFiles();
  } catch (error) {
    if (request === selection) $('status').textContent = 'Не удалось открыть пак. '+error.message;
  }
}

function renderFiles() {
  cleanGallery();
  const query = $('fileSearch').value.trim().toLowerCase();
  const namespace = $('namespace').value;
  if (!fileMatches || fileMatches.query !== query || fileMatches.namespace !== namespace) {
    const groups = Object.fromEntries(Object.keys(types).map(type => [type,[]]));
    for (const file of files) {
      if ((namespace && file.namespace !== namespace) || !file.path.toLowerCase().includes(query)) continue;
      groups.all.push(file);
      groups[file.type].push(file);
    }
    fileMatches = {query,namespace,groups};
  }
  const groups = fileMatches.groups;
  const tabs = $('tabs');
  const focused = tabs.contains(document.activeElement) ? document.activeElement.dataset.type : null;
  tabs.replaceChildren();
  for (const [type,label] of Object.entries(types)) {
    const tab = node('button',label+' · '+countFormat.format(groups[type].length));
    tab.dataset.type = type;
    tab.setAttribute('aria-pressed',String(type === category));
    tab.onclick = () => { category = type; page = 0; renderFiles(); };
    tabs.append(tab);
    if (focused === type) tab.focus({preventScroll:true});
  }
  const filtered = groups[category];
  const pages = Math.ceil(filtered.length/pageSize);
  $('resultCount').textContent = 'Найдено '+countFormat.format(filtered.length);
  $('pages').hidden = pages < 2;
  $('pageInfo').textContent = (page+1)+' / '+pages;
  $('previous').disabled = page === 0;
  $('next').disabled = page+1 >= pages;
  const gallery = $('gallery');
  if (!filtered.length) {
    gallery.append(node('div','В этой категории ничего не найдено','empty'));
    return;
  }
  const thumbnails = new Map();
  const queue = [];
  const controller = new AbortController();
  thumbnailRender = controller;
  let running = false;
  function showThumbnail(target, source) {
    const image = node('img');
    image.alt = '';
    image.src = source;
    target.replaceChildren(image);
  }
  async function renderModelThumbnails() {
    if (running) return;
    running = true;
    const {signal} = controller;
    try {
      while (queue.length && !signal.aborted) {
        const target = queue.shift();
        const file = thumbnails.get(target);
        try {
          const json = JSON.parse((await file.entry.async('string')).replace(/^\uFEFF/,''));
          const choices = PackModel.choices(json,file.namespace);
          for (let index=0; index<Math.min(choices.length,4) && !signal.aborted; index++) {
            try {
              const image = await PackModel.preview({json,namespace:file.namespace,choice:choices[index],
                read:readModelAsset,signal,thumbnail:true});
              signal.throwIfAborted();
              if (modelThumbnails.size >= 144) modelThumbnails.delete(modelThumbnails.keys().next().value);
              modelThumbnails.set(file.path,{image,index});
              showThumbnail(target,image);
              break;
            } catch {}
          }
        } catch {}
        await new Promise(resolve => setTimeout(resolve,0));
      }
    } finally { running = false; }
  }
  const imageQueue = [];
  let activeImages = 0;
  function decodeImages() {
    while (activeImages < 3 && imageQueue.length && !controller.signal.aborted) {
      const target = imageQueue.shift();
      const file = thumbnails.get(target);
      activeImages++;
      file.entry.async('uint8array').then(data => {
        if (!target.isConnected) return;
        const url = URL.createObjectURL(new Blob([data],{type:imageTypes[file.ext]}));
        galleryUrls.add(url);
        const img = node('img');
        img.alt = '';
        img.src = url;
        img.onerror = () => { target.textContent = 'PNG'; };
        target.replaceChildren(img);
      }).catch(() => { if (!controller.signal.aborted) target.textContent = 'Ошибка'; }).finally(() => {activeImages--;decodeImages();});
    }
  }
  const observer = new IntersectionObserver(entries => {
    for (const item of entries) {
      if (!item.isIntersecting) continue;
      observer.unobserve(item.target);
      const file = thumbnails.get(item.target);
      if (file.type === 'model') {
        queue.push(item.target);
        continue;
      }
      imageQueue.push(item.target);
    }
    if (queue.length) void renderModelThumbnails();
    decodeImages();
  },{rootMargin:'120px'});
  thumbObserver = observer;
  for (const file of filtered.slice(page*pageSize,(page+1)*pageSize)) {
    const tile = node('button',undefined,'tile');
    tile.title = file.path;
    const thumb = node('span',file.type === 'model' ? '3D' : file.ext.toUpperCase().slice(0,10),'thumb');
    if (file.type === 'model') thumb.classList.add('model-thumb');
    tile.append(thumb,node('strong',file.name),node('small',file.namespace || size(file.bytes)));
    tile.onclick = () => showPreview(file);
    const frame = node('div',undefined,'tile-frame');
    frame.append(tile);
    if (textureParts(file.path)) {
      frame.append(trashButton('Удалить текстуру '+file.name,event => deletePackFile(file,event.currentTarget),'tile-trash'));
    }
    gallery.append(frame);
    const cached = file.type === 'model' && modelThumbnails.get(file.path);
    if (cached) showThumbnail(thumb,cached.image);
    else if ((file.type === 'image' || file.type === 'model') && file.bytes <= 8*1048576) {
      thumbnails.set(thumb,file);
      observer.observe(thumb);
    }
  }
}

function jsonPreview(root,text,file) {
  try {
    const parsed = JSON.parse(text);
    if (file.type === 'model') {
      const links = node('div',undefined,'refs');
      const refs = new Set(Object.values(parsed.textures || {}));
      for (const ref of refs) {
        if (typeof ref !== 'string' || ref.startsWith('#')) continue;
        const [namespace, resource] = ref.includes(':') ? ref.split(':') : ['minecraft',ref];
        const texture = byPath.get('assets/'+namespace+'/textures/'+resource+'.png');
        if (!texture) continue;
        const link = node('button','↗ '+ref);
        link.onclick = () => showPreview(texture);
        links.append(link);
      }
      if (links.childElementCount) root.append(links);
    }
    text = JSON.stringify(parsed,null,2);
  } catch {}
  root.append(node('pre',text));
}

async function readModelAsset(path, type) {
  const local = byPath.get(path)?.entry;
  const entry = local || vanillaArchive?.file(path);
  if (!entry || entry._data.uncompressedSize > 8*1048576) return null;
  if (type === 'json') return JSON.parse((await entry.async('string')).replace(/^\uFEFF/,''));
  const data = await entry.async('uint8array');
  const url = URL.createObjectURL(new Blob([data],{type:'image/png'}));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const metadata = local ? byPath.get(path+'.mcmeta')?.entry : vanillaArchive?.file(path+'.mcmeta');
    if (metadata && metadata._data.uncompressedSize <= 65536) {
      try {
        const {animation} = JSON.parse((await metadata.async('string')).replace(/^\uFEFF/,''));
        if (animation) {
          const side = Math.min(image.width,image.height);
          const width = animation.width ?? (animation.height ? image.width : side);
          const height = animation.height ?? (animation.width ? image.height : side);
          const columns = Math.floor(image.width/width);
          const rows = Math.floor(image.height/height);
          const first = animation.frames?.[0];
          const index = (typeof first === 'object' ? first?.index : first) ?? 0;
          if ([width,height,index].every(Number.isInteger) && width>0 && height>0 &&
              index>=0 && index<columns*rows && (width!==image.width || height!==image.height)) {
            const frame = node('canvas');
            frame.width = width;
            frame.height = height;
            frame.getContext('2d').drawImage(image,(index%columns)*width,Math.floor(index/columns)*height,width,height,0,0,width,height);
            return frame;
          }
        }
      } catch {}
    }
    return image;
  } catch { return null; }
  finally { URL.revokeObjectURL(url); }
}

function showModel(root,file,text,synthetic) {
  const json = synthetic || JSON.parse(text);
  const choices = PackModel.choices(json,file.namespace);
  const controls = node('div',undefined,'model-controls');
  const stage = node('div',undefined,'model-stage');
  const status = node('div',undefined,'model-status');
  status.setAttribute('role','status');
  const view = node('select');
  view.setAttribute('aria-label','Вариант модели');
  choices.forEach((choice,index) => {
    const refs = choice.refs.map(ref => ref.join(':')).join(' + ');
    view.add(new Option(refs ? choice.label+' · '+refs : choice.label,index));
  });
  const initial = modelThumbnails.get(file.path)?.index;
  if (initial !== undefined && choices[initial]) view.value = String(initial);
  const decrease = node('button','−');
  const increase = node('button','+');
  const reset = node('button','Сбросить вид');
  const attach = node('button','Подключить Minecraft JAR');
  decrease.setAttribute('aria-label','Уменьшить 3D модель');
  increase.setAttribute('aria-label','Увеличить 3D модель');
  controls.append(view,decrease,increase,reset);
  view.hidden = choices.length < 2;
  root.replaceChildren(controls,stage,status);
  if (!synthetic) {
    const source = node('details',undefined,'model-source');
    source.append(node('summary','Исходный JSON'));
    jsonPreview(source,text,file);
    root.append(source);
  }
  let result;
  decrease.onclick = () => result?.scale(1/1.2);
  increase.onclick = () => result?.scale(1.2);
  reset.onclick = () => result?.reset();
  attach.onclick = () => $('vanillaJar').click();

  function report(message, dependencies) {
    status.replaceChildren(node('span',message));
    if (dependencies) status.append(attach);
  }
  async function draw() {
    modelRender?.abort();
    result = null;
    const controller = new AbortController();
    modelRender = controller;
    const {signal} = controller;
    decrease.disabled = increase.disabled = reset.disabled = true;
    status.replaceChildren();
    stage.replaceChildren(node('span','Загрузка модели…'));
    try {
      const choice = choices[Number(view.value)];
      if (!choice) throw new Error('В файле нет поддерживаемых вариантов модели.');
      const loaded = await PackModel.preview({container:stage,json,namespace:file.namespace,choice,read:readModelAsset,signal});
      if (signal.aborted) return;
      result = loaded;
      decrease.disabled = increase.disabled = reset.disabled = false;
      if (result.notes.length) report('Не найдены: '+result.notes.slice(0,4).join(' · '),true);
      else report('Перетаскивание — вращение · Колесо — масштаб',false);
    } catch (error) {
      if (signal.aborted) return;
      stage.replaceChildren(node('span','3D предпросмотр недоступен'));
      report(error.message,true);
    }
  }
  view.onchange = draw;
  $('vanillaJar').onchange = async () => {
    const input = $('vanillaJar').files[0];
    if (!input) return;
    try {
      if (input.size > 128*1048576) throw new Error('Файл больше 128 МБ.');
      const archive = await JSZip.loadAsync(input);
      if (!archive.folder('assets/minecraft/models').file(/\.json$/).length) throw new Error('В архиве не найдены модели Minecraft.');
      vanillaArchive = archive;
      modelThumbnails.clear();
      renderFiles();
      if (stage.isConnected) draw();
    } catch (error) {
      if (stage.isConnected) report(error.message,true);
    } finally { $('vanillaJar').value = ''; }
  };
  draw();
}

async function showPreview(file) {
  const request = ++previewId;
  modelRender?.abort();
  release(previewUrls);
  const dialog = $('preview');
  const root = $('previewBody');
  const details = $('details');
  $('fileName').textContent = file.name;
  $('renameTexture').hidden = !textureParts(file.path);
  $('renameTexture').onclick = () => openTextureEditor(file);
  $('removeFile').hidden = file.path.toLowerCase() === 'pack.mcmeta';
  $('removeFile').onclick = event => deletePackFile(file,event.currentTarget);
  $('filePath').textContent = file.path;
  details.textContent = size(file.bytes);
  root.replaceChildren(node('p','Загрузка…'));
  $('saveFile').onclick = async () => {
    try { download(await file.entry.async('uint8array'),file.name); }
    catch (error) { details.textContent = 'Ошибка скачивания. '+error.message; }
  };
  if (!dialog.open) dialog.showModal();
  if (file.bytes > 24*1048576 || file.type === 'other') {
    root.replaceChildren(node('p','Скачайте файл, чтобы открыть его в подходящей программе.'));
    return;
  }
  try {
    const media = file.type === 'image' || file.type === 'audio';
    const data = await file.entry.async(media ? 'uint8array' : 'string');
    if (request !== previewId || !dialog.open) return;
    root.replaceChildren();
    if (file.type === 'model') { showModel(root,file,data); return; }
    if (!media) { jsonPreview(root,data,file); return; }
    const url = URL.createObjectURL(new Blob([data],{type:imageTypes[file.ext] || audioTypes[file.ext]}));
    previewUrls.add(url);
    if (file.type === 'audio') {
      const audio = node('audio');
      audio.src = url;
      audio.controls = true;
      root.append(audio);
      return;
    }
    const stage = node('div',undefined,'image-stage');
    const img = node('img');
    const zoom = node('div',undefined,'zoom');
    const zoomLabel = node('span');
    let scale;
    const update = () => {
      img.style.width = Math.max(1,Math.round(img.naturalWidth*scale))+'px';
      zoomLabel.textContent = Math.round(scale*100)+'%';
    };
    for (const [label,change] of [['−',0.5],['1:1',1],['+',2]]) {
      const button = node('button',label);
      button.onclick = () => { scale = change === 1 ? 1 : Math.max(.0625,Math.min(32,scale*change)); update(); };
      zoom.append(button);
    }
    zoom.append(zoomLabel);
    stage.append(img);
    root.append(stage,zoom);
    const texture = /^assets\/([^/]+)\/textures\/(blocks?|items?)\/(.+)\.png$/i.exec(file.path);
    if (texture) {
      const [,ns,kind,name] = texture;
      const block = kind.startsWith('block');
      const button = node('button',block ? 'На кубе' : 'Как предмет');
      button.onclick = () => {
        const ref = ns+':'+kind+'/'+name;
        const synthetic = block ? {parent:'minecraft:block/cube_all',textures:{all:ref}}
          : {parent:'minecraft:item/generated',textures:{layer0:ref}};
        showModel(root,file,'',synthetic);
        const back = node('button','Открыть текстуру');
        back.onclick = () => showPreview(file);
        root.querySelector('.model-controls').append(back);
      };
      zoom.append(button);
    }
    img.alt = file.name;
    img.onload = () => {
      if (request !== previewId) return;
      scale = Math.min(16,Math.max(.0625,Math.min(420/img.naturalWidth,360/img.naturalHeight)));
      details.textContent = img.naturalWidth+' × '+img.naturalHeight+' px · '+size(file.bytes);
      update();
    };
    img.onerror = () => { if (request === previewId) stage.textContent = 'Изображение не удалось открыть.'; };
    img.src = url;
  } catch (error) {
    if (request === previewId) root.replaceChildren(node('p','Ошибка чтения файла. '+error.message));
  }
}

async function writeImport(operation,value) {
  const db = await storage;
  await new Promise((resolve,reject) => {
    const transaction = db.transaction('imports','readwrite');
    transaction.objectStore('imports')[operation](value);
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
}

async function importPacks(inputs) {
  let last;
  const errors = [];
  $('import').disabled = true;
  try {
    for (const input of inputs) {
      try {
        if (!/\.zip$/i.test(input.name)) throw new Error('выберите ZIP');
        if (input.size > 256*1048576) throw new Error('архив больше 256 МБ');
        let bytes = input;
        let archive = await JSZip.loadAsync(input);
        if (!archive.file('pack.mcmeta')) {
          const roots = Object.keys(archive.files).filter(name => /^[^/]+\/pack\.mcmeta$/.test(name));
          if (roots.length !== 1) throw new Error('в ZIP не найден однозначный pack.mcmeta');
          const prefix = roots[0].slice(0,-11);
          const normalized = new JSZip();
          for (const item of Object.values(archive.files)) {
            if (!item.dir && item.name.startsWith(prefix)) normalized.file(item.name.slice(prefix.length),item.async('uint8array'));
          }
          bytes = await normalized.generateAsync({type:'uint8array',compression:'DEFLATE'});
          archive = await JSZip.loadAsync(bytes);
        }
        const info = JSON.parse((await archive.file('pack.mcmeta').async('string')).replace(/^\uFEFF/,''));
        if (!info.pack || typeof info.pack !== 'object') throw new Error('повреждён pack.mcmeta');
        const entries = Object.values(archive.files).filter(f => !f.dir);
        const icon = archive.file('pack.png');
        const iconData = icon && icon._data.uncompressedSize < 100000 ? 'data:image/png;base64,'+await icon.async('base64') : '';
        last = {name:input.name,aliases:[],desc:JSON.stringify(info.pack.description ?? ''),files:entries.length,
          importId:input.name+' '+input.size+' '+input.lastModified,
          bytes:bytes.size ?? bytes.length,input:bytes,icon:iconData};
        const prior = packs.findIndex(pack => pack.importId === last.importId);
        if (prior !== -1) packs.splice(prior,1);
        packs.unshift(last);
        try { await writeImport('put',last); }
        catch { errors.push(input.name+' доступен до закрытия вкладки. Браузер не сохранил импорт.'); }
      } catch (error) { errors.push(input.name+' — '+error.message); }
    }
    if (last) {
      $('packSearch').value = '';
      if (removed(last)) changePack(last,{removed:false});
      renderPacks();
      await openPack(last,false);
    }
    if (errors.length) $('status').textContent = errors.join(' · ');
  } finally {
    $('import').disabled = false;
    $('upload').value = '';
  }
}

$('packSearch').oninput = renderPacks;
$('fileSearch').oninput = () => {
  clearTimeout(fileSearchTimer);
  fileSearchTimer = setTimeout(() => {page = 0; renderFiles();},120);
};
$('namespace').onchange = () => {clearTimeout(fileSearchTimer);page = 0;renderFiles();};
function closePackEditor() {
  $('packEditor').hidden = true;
  $('name').hidden = !active;
}
$('name').onclick = () => {
  if (!active) return;
  $('packName').value = packName(active);
  $('name').hidden = true;
  $('packEditor').hidden = false;
  $('packName').focus();
  $('packName').select();
};
$('cancelPackName').onclick = () => {closePackEditor();$('name').focus();};
$('packEditor').onkeydown = event => {
  if (event.key === 'Escape') {event.preventDefault();$('cancelPackName').click();}
};
$('packEditor').onsubmit = event => {
  event.preventDefault();
  const input = $('packName');
  const name = input.value.trim().replace(/\.zip$/i,'').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim();
  if (!active || !name) {
    input.setCustomValidity('Введите название пака.');
    input.reportValidity();
    return;
  }
  if (!changePack(active,{name})) return;
  $('name').textContent = packName(active);
  renderPacks();
  closePackEditor();
  $('name').focus();
};
$('packName').oninput = () => $('packName').setCustomValidity('');
async function removePack(pack,button) {
  button.disabled = true;
  try {
    if (pack.importId) {
      await writeImport('delete',pack.importId);
      packs.splice(packs.indexOf(pack),1);
      const key = keyOf(pack);
      const changes = {...layout.changes};
      delete changes[key];
      saveLayout(layout.order.filter(item=>item!==key),changes);
    } else if (!changePack(pack,{removed:true})) return;
    if (active !== pack) {
      renderPacks();
      return;
    }
    active = undefined;
    selection++;
    clearTimeout(fileSearchTimer);
    zip = null;
    files = [];
    byPath.clear();
    cleanGallery();
    renderPacks();
    const next = orderedPacks().find(item => !removed(item));
    if (next) openPack(next,true);
    else {
      closePackEditor();
      $('emptyPackTitle').hidden = false;
      for (const id of ['description','meta','status']) $(id).textContent = '';
      for (const id of ['cover','download','toolbar','pages']) $(id).hidden = true;
    }
  } catch (error) {
    $('status').textContent = 'Не удалось удалить пак. '+error.message;
  } finally {button.disabled = false;}
}
let textureFile;
function refreshEditedGallery() {
  files = Object.values(zip.files).filter(entry=>!entry.dir).map(describe).sort((a,b)=>collator.compare(a.path,b.path));
  byPath = new Map(files.map(file=>[file.path,file]));
  $('meta').textContent = $('meta').textContent.replace(/^.*? файлов/,countFormat.format(files.length)+' файлов');
  modelThumbnails.clear();
  fileMatches = undefined;
  page = 0;
  renderFiles();
}
function deletePackFile(file,button) {
  if (!zip || changingFiles || file.path.toLowerCase() === 'pack.mcmeta' || !zip.file(file.path)) return;
  button.disabled = true;
  try {
    const edits = editsOf(active);
    const original = basePath(edits,file.path);
    const deleted = [...new Set([...edits.removed,original])];
    const moves = edits.moves.filter(([from])=>from!==original);
    if (!changePack(active,{files:{moves,removed:deleted}})) return;
    removeArchiveFile(zip,file.path);
    if ($('preview').open) $('preview').close();
    refreshEditedGallery();
    $('status').textContent = 'Удалён файл '+file.name;
  } finally {button.disabled = false;}
}
function openTextureEditor(file) {
  if (!zip || changingFiles) return;
  textureFile = file;
  $('textureTitle').textContent = file ? 'Переименовать текстуру' : 'Переименовать текстуры';
  $('findTextureLabel').hidden = $('findTexture').hidden = Boolean(file);
  $('findTexture').required = !file;
  $('findTexture').value = '';
  $('newTextureLabel').textContent = file ? 'Новое имя файла' : 'Заменить на';
  $('newTexture').value = file ? textureParts(file.path).stem : '';
  $('textureStatus').textContent = '';
  $('textureEditor').showModal();
  (file ? $('newTexture') : $('findTexture')).focus();
  if (file) $('newTexture').select();
}
$('renameTextures').onclick = () => openTextureEditor();
$('closeTextureEditor').onclick = () => $('textureEditor').close();
$('textureForm').onsubmit = async event => {
  event.preventDefault();
  if (!zip || changingFiles) return;
  const archive = zip, pack = active;
  const next = $('newTexture').value.trim(), match = $('findTexture').value.trim();
  const submit = $('textureForm').querySelector('[type=submit]');
  submit.disabled = true;
  changingFiles = true;
  try {
    const current = new Map();
    for (const file of textureFile ? [textureFile] : files) {
      const parts = textureParts(file.path);
      if (!parts || (!textureFile && (!match || !parts.stem.includes(match)))) continue;
      const renamed = texturePath(file.path,textureFile ? next : parts.stem.replaceAll(match,next));
      if (renamed !== file.path) current.set(file.path,renamed);
    }
    if (!current.size) throw Error('Нет имён, которые нужно изменить.');
    checkTextureMoves(archive,current);
    const edits = editsOf(pack), combined = new Map(edits.moves);
    for (const [from,to] of current) {
      const original = basePath(edits,from);
      if (original === to) combined.delete(original);
      else combined.set(original,to);
    }
    // Build the result from the source ZIP so references remain deterministic on every reopen.
    const reloaded = await JSZip.loadAsync(await getBytes(pack));
    for (const path of edits.removed) removeArchiveFile(reloaded,path);
    await applyTextureMoves(reloaded,combined);
    if (pack !== active || archive !== zip) return;
    if (!changePack(pack,{files:{moves:[...combined],removed:edits.removed}})) return;
    zip = reloaded;
    $('textureEditor').close();
    if ($('preview').open) $('preview').close();
    refreshEditedGallery();
    $('status').textContent = 'Переименовано текстур: '+current.size;
  } catch (error) {
    $('textureStatus').textContent = error.message;
  } finally {
    submit.disabled = false;
    changingFiles = false;
  }
};
$('previous').onclick = () => { page--; renderFiles(); $('toolbar').scrollIntoView({block:'start'}); };
$('next').onclick = () => { page++; renderFiles(); $('toolbar').scrollIntoView({block:'start'}); };
$('import').onclick = () => $('upload').click();
$('upload').onchange = () => importPacks([...$('upload').files]);
$('close').onclick = () => $('preview').close();
$('preview').addEventListener('close',() => {
  if ($('preview').open) return;
  previewId++;
  modelRender?.abort();
  $('previewBody').replaceChildren();
  release(previewUrls);
});
let dragDepth = 0;
window.addEventListener('dragenter',event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  dragDepth++;
  $('dropHint').hidden = false;
});
window.addEventListener('dragover',event => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault();
});
window.addEventListener('dragleave',() => {
  dragDepth = Math.max(0,dragDepth-1);
  if (!dragDepth) $('dropHint').hidden = true;
});
window.addEventListener('drop',event => {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  dragDepth = 0;
  $('dropHint').hidden = true;
  if (!$('import').disabled) importPacks([...event.dataTransfer.files]);
});
renderPacks();
const initial = orderedPacks().find(pack => !removed(pack));
if (initial) openPack(initial,false);
async function importLegacyLibrary() {
  if (location.hostname !== 'packshelf.localhost') return;
  const response = await fetch('/migration/index.json');
  if (response.status === 404) return;
  if (!response.ok) throw Error('Не удалось прочитать список паков для переноса.');
  const legacy = await response.json();
  const db = await storage;
  const getKeys = db.transaction('imports').objectStore('imports').getAllKeys();
  const existing = await new Promise((resolve,reject) => {
    getKeys.onsuccess = () => resolve(new Set(getKeys.result));
    getKeys.onerror = () => reject(getKeys.error);
  });
  const done = new Set(JSON.parse(localStorage.getItem('packshelf-migrated-ids') || '[]'));
  for (const [index,pack] of legacy.entries()) {
    if (existing.has(pack.importId) || done.has(pack.importId)) continue;
    const archive = await fetch('/migration/'+index+'.bin');
    if (!archive.ok) throw Error('Не удалось перенести '+pack.name);
    const input = await archive.blob();
    if (input.size !== pack.bytes) throw Error('Неполный архив '+pack.name);
    await writeImport('put',{...pack,input});
    done.add(pack.importId);
    localStorage.setItem('packshelf-migrated-ids',JSON.stringify([...done]));
  }
}
async function loadLibrary() {
  try {
    await importLegacyLibrary();
  } catch (error) {
    $('status').textContent = error.message;
  }
  const db = await storage;
  const request = db.transaction('imports').objectStore('imports').getAll();
  request.onsuccess = () => {
    const loaded = request.result.filter(saved => !packs.some(pack => pack.importId === saved.importId));
    packs.unshift(...loaded);
    renderPacks();
    if (!active && loaded.some(pack => !removed(pack))) openPack(orderedPacks().find(pack => !removed(pack)),false);
  };
}
loadLibrary().catch(error => { $('status').textContent = 'Хранилище недоступно. '+error.message; });
