const fs = require('node:fs');
const path = require('node:path');
const [root,output,russian] = process.argv.slice(2);
if (!root || !output) throw Error('Usage: minecraft-assets.cjs asset-workdir output.js [ru_ru.json]');
const read = file => fs.readFileSync(file, 'utf8');
const readJson = file => JSON.parse(read(file));
const textures = Object.fromEntries(readJson(root + '/texture-names.json').map((name, i) => [name, i]));
const short = path => path?.replace(/^(minecraft:)?block\//, '');
const models = {};
function resolve(name) {
  if (Object.hasOwn(models, name)) return models[name];
  const file = root + '/models/block/' + name + '.json';
  if (!fs.existsSync(file)) return {};
  const model = readJson(file);
  const parent = model.parent ? resolve(short(model.parent)) : {};
  return models[name] = {
    elements: model.elements ?? parent.elements,
    textures: {...parent.textures, ...model.textures}
  };
}
const baked = {};
for (const file of fs.readdirSync(root + '/models/block')) {
  const name = file.slice(0, -5);
  const {elements, textures: aliases} = resolve(name);
  if (!elements) continue;
  baked[name] = elements.map(element => {
    const faces = {};
    for (const [direction, face] of Object.entries(element.faces)) {
      let texture = face.texture;
      const seen = new Set();
      while (texture?.startsWith('#') && !seen.has(texture)) {
        seen.add(texture);
        texture = aliases[texture.slice(1)];
      }
      const tile = textures[short(texture)];
      if (Number.isInteger(tile)) faces[direction] = [tile, face.uv, face.rotation, face.tintindex, face.cullface];
    }
    return {from:element.from,to:element.to,rotation:element.rotation,faces};
  }).filter(element => Object.keys(element.faces).length);
}
const states = {};
for (const file of fs.readdirSync(root + '/blockstates')) {
  states[file.slice(0,-5)] = readJson(root + '/blockstates/' + file);
}

const language = russian ? readJson(russian) : fs.existsSync(path.join(root,'en_us.json')) ? readJson(path.join(root,'en_us.json')) : {};
const names = Object.fromEntries(Object.entries(language).filter(([id]) => id.startsWith('block.minecraft.')).map(([id,name]) => [id.slice(16),name]));
const data = {textures,baked,states,opaque:readJson(path.join(root,'texture-opacity.json'))};
const atlas = 'data:image/png;base64,' + fs.readFileSync(path.join(root,'blocks.png')).toString('base64');
fs.mkdirSync(path.dirname(output),{recursive:true});
fs.writeFileSync(output,'const blockAtlas = ' + JSON.stringify(atlas) + ';\nconst blockAssets = ' + JSON.stringify(data) + ';\nconst blockNames = ' + JSON.stringify(names) + ';\n');
