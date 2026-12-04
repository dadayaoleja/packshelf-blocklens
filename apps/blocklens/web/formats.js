function readNBT(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder();
  let pos = 0;
  function number(method, size) {
    const value = view[method](pos);
    pos += size;
    return value;
  }
  const byte = () => number('getUint8', 1);
  const int = () => number('getInt32', 4);
  function take(n) {
    if (n < 0 || pos + n > bytes.length) throw Error('Повреждённый или неполный NBT.');
    const start = pos;
    pos += n;
    return bytes.subarray(start, pos);
  }
  const string = () => decoder.decode(take(number('getUint16', 2)));
  function payload(type, depth) {
    if (depth > 100) throw Error('Слишком глубокая вложенность NBT.');
    switch (type) {
      case 1: return number('getInt8', 1);
      case 2: return number('getInt16', 2);
      case 3: return int();
      case 4: return number('getBigInt64', 8);
      case 5: return number('getFloat32', 4);
      case 6: return number('getFloat64', 8);
      case 7: return take(int());
      case 8: return string();
      case 9: {
        const element = byte(), count = int();
        if (count < 0 || count > bytes.length - pos || (count && !element)) throw Error('Некорректный список NBT.');
        return Array.from({length: count}, () => payload(element, depth + 1));
      }
      case 10: {
        const result = Object.create(null);
        for (let tag = byte(); tag !== 0; tag = byte()) {
          const key = string();
          result[key] = payload(tag, depth + 1);
        }
        return result;
      }
      case 11:
      case 12: {
        const size = type === 11 ? 4 : 8;
        const count = int(), data = take(count * size);
        return new DataView(data.buffer, data.byteOffset, data.byteLength);
      }
      default: throw Error('Неизвестный тег NBT.');
    }
  }
  if (byte() !== 10) throw Error('Ожидался файл Minecraft Java NBT.');
  string();
  return payload(10, 0);
}

async function decodeFile(file) {
  const maxBytes = 128 * 1024 * 1024;
  if (file.size > maxBytes) throw Error('Файл превышает лимит 128 МБ.');
  const [a, b] = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const format = a === 31 && b === 139 ? 'gzip' : a === 120 && ((a * 256 + b) % 31 === 0) ? 'deflate' : null;
  if (!format) return readNBT(await file.arrayBuffer());
  const reader = file.stream().pipeThrough(new DecompressionStream(format)).getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw Error('Распакованный файл превышает лимит 128 МБ.');
    }
    chunks.push(value);
  }
  return readNBT(await new Blob(chunks).arrayBuffer());
}

const stateName = state => {
  if (typeof state?.Name !== 'string') throw Error('Повреждена палитра блоков.');
  const entries = Object.entries(state.Properties || {});
  return entries.length ? state.Name + '[' + entries.map(([key, value]) => key + '=' + value).join(',') + ']' : state.Name;
};
const air = /^(?:minecraft:)?(?:air|cave_air|void_air|structure_void)(?:\[|$)/;


const legacyNames = {
  0:'air',1:'stone',2:'grass_block',3:'dirt',4:'cobblestone',5:'oak_planks',7:'bedrock',8:'water',9:'water',
  10:'lava',11:'lava',12:'sand',13:'gravel',14:'gold_ore',15:'iron_ore',16:'coal_ore',17:'oak_log',
  18:'oak_leaves',19:'sponge',20:'glass',21:'lapis_ore',22:'lapis_block',24:'sandstone',30:'cobweb',
  31:'short_grass',35:'white_wool',41:'gold_block',42:'iron_block',43:'stone',44:'stone_slab',45:'bricks',
  46:'tnt',47:'bookshelf',48:'mossy_cobblestone',49:'obsidian',50:'torch',53:'oak_stairs',54:'chest',
  55:'redstone_wire',56:'diamond_ore',57:'diamond_block',58:'crafting_table',60:'farmland',61:'furnace',
  64:'oak_door',65:'ladder',67:'cobblestone_stairs',78:'snow',79:'ice',80:'snow_block',82:'clay',
  85:'oak_fence',87:'netherrack',88:'soul_sand',89:'glowstone',95:'white_stained_glass',98:'stone_bricks',
  101:'iron_bars',102:'glass_pane',103:'melon',108:'brick_stairs',109:'stone_brick_stairs',110:'mycelium',
  112:'nether_bricks',121:'end_stone',125:'oak_planks',126:'oak_slab',129:'emerald_ore',133:'emerald_block',
  152:'redstone_block',155:'quartz_block',156:'quartz_stairs',159:'white_terracotta',160:'white_stained_glass_pane',
  161:'acacia_leaves',162:'acacia_log',165:'slime_block',168:'prismarine',169:'sea_lantern',172:'terracotta',
  173:'coal_block',174:'packed_ice',179:'red_sandstone',201:'purpur_block',206:'end_stone_bricks',
  213:'magma_block',214:'nether_wart_block',215:'red_nether_bricks',216:'bone_block',251:'white_concrete',252:'white_concrete_powder'
};
const dyes = 'white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black'.split(' ');
const woods = 'oak spruce birch jungle acacia dark_oak'.split(' ');
function legacyName(id, data) {
  const name = legacyNames[id];
  if (!name) return 'legacy:block_' + id + '[data=' + data + ']';
  if (name.startsWith('white_')) return 'minecraft:' + name.replace('white', dyes[data]);
  if (id === 5 || id === 125 || id === 126) return 'minecraft:' + name.replace('oak', woods[data & 7] || 'oak');
  if ([17,18,161,162].includes(id)) {
    const wood = woods[(id >= 161 ? 4 : 0) + (data & (id >= 161 ? 1 : 3))];
    return 'minecraft:' + wood + (name.endsWith('log') ? '_log' : '_leaves');
  }
  if (id === 1) return 'minecraft:' + (['stone','granite','polished_granite','diorite','polished_diorite','andesite','polished_andesite'][data] || name);
  if (id === 12 && data === 1) return 'minecraft:red_sand';
  if (id === 44 && (data & 8)) return 'minecraft:stone_slab[type=top]';
  return 'minecraft:' + name;
}

function parseModel(root) {
  const blocks = new Map(), names = [], ids = new Map();
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let format;
  function bounds(origin, dims) {
    const size = dims.reduce((a,b) => a*b, 1);
    if (origin.some(n => !Number.isSafeInteger(n)) || dims.some(n => !Number.isSafeInteger(n) || n < 1) || !Number.isSafeInteger(size) || origin.some((n,i) => !Number.isSafeInteger(n+dims[i]))) {
      throw Error('Некорректные размеры схемы.');
    }
    min = min.map((v,i) => Math.min(v, origin[i]));
    max = max.map((v,i) => Math.max(v, origin[i]+dims[i]));
    return size;
  }
  function put(x, y, z, name) {
    if (typeof name !== 'string') throw Error('Индекс блока отсутствует в палитре.');
    if (air.test(name)) return;
    if (!ids.has(name)) { ids.set(name, names.length); names.push(name); }
    blocks.set([x,y,z].join(','), ids.get(name));
  }
  function fill(origin, dims, lookup) {
    const size = bounds(origin, dims), [w,,l] = dims;
    for (let i=0; i<size; i++) {
      put(origin[0]+i%w, origin[1]+Math.floor(i/(w*l)), origin[2]+Math.floor(i/w)%l, lookup(i));
    }
  }
  const xyz = value => [value?.x, value?.y, value?.z];
  const short = n => Number.isInteger(n) ? n & 65535 : NaN;
  const dimsOf = r => [r.Width,r.Height,r.Length].map(short);
  if (root.Regions) {
    format = 'Litematica';
    for (const region of Object.values(root.Regions)) {
      const signed = xyz(region.Size), dims = signed.map(Math.abs);
      const origin = xyz(region.Position).map((n,i) => n + Math.min(0, signed[i]+1));
      const palette = region.BlockStatePalette.map(stateName), data = region.BlockStates;
      const bits = Math.max(2, Math.ceil(Math.log2(palette.length)));
      const mask = (1n << BigInt(bits)) - 1n;
      if (palette.length === 1 && air.test(palette[0]) && data.byteLength >= Math.ceil(dims.reduce((a,b) => a*b,1)*bits/64)*8) {
        bounds(origin,dims);
        continue;
      }
      const size = dims.reduce((a,b) => a*b,1);
      const readPalette = typeof createRustPaletteReader === 'function' ? createRustPaletteReader(data,bits,size) : null;
      fill(origin,dims,i => {
        if (readPalette) return palette[readPalette(i)];
        const bit = i*bits, word = Math.floor(bit/64), shift = bit%64;
        let value = data.getBigUint64(word*8) >> BigInt(shift);
        if (shift+bits > 64) value |= data.getBigUint64((word+1)*8) << BigInt(64-shift);
        return palette[Number(value & mask)];
      });
    }
  } else if (root.Schematic || root.Palette || root.Blocks?.Palette) {
    const s = root.Schematic || root, data = s.Blocks?.Data || s.BlockData;
    const palette = new Map(Object.entries(s.Blocks?.Palette || s.Palette).map(([name,id]) => [id,name]));
    format = 'Sponge v' + (s.Version || '?');
    let cursor = 0;
    fill([0,0,0], dimsOf(s), () => {
      let id = 0;
      for (let shift=0; shift<=28; shift+=7) {
        if (cursor >= data.length) break;
        const value = data[cursor++];
        id += (value & 127) * 2**shift;
        if (value < 128) return palette.get(id);
      }
      throw Error('Повреждён массив блоков Sponge.');
    });
  } else if (root.Blocks instanceof Uint8Array && root.Width != null) {
    format = 'MCEdit';
    const mapped = new Map(Object.entries(root.SchematicaMapping || {}).map(([name,id]) => [id,name]));
    for (const [id,name] of Object.entries(root.BlockIDs || {})) mapped.set(Number(id),name);
    fill([0,0,0], dimsOf(root), i => {
      if (i >= root.Blocks.length) throw Error('Повреждён массив блоков MCEdit.');
      const packed = root.AddBlocks?.[Math.floor(i / 2)] || 0;
      const id = root.Blocks[i] + (((packed >> ((i & 1)*4)) & 15) << 8);
      return mapped.get(id) || legacyName(id,(root.Data?.[i] || 0) & 15);
    });
  } else if (Array.isArray(root.blocks) && Array.isArray(root.size)) {
    format = 'Структура Java NBT';
    const palette = (root.palette || root.palettes?.[0]).map(stateName);
    bounds([0,0,0],root.size);
    for (const block of root.blocks) {
      if (block.pos?.length !== 3 || block.pos.some((v,i) => !Number.isInteger(v) || v < 0 || v >= root.size[i])) {
        throw Error('Блок находится за пределами структуры.');
      }
      put(...block.pos, palette[block.state]);
    }
  } else throw Error('В NBT не найдена схема или структура Minecraft Java.');
  if (!Number.isFinite(min[0])) throw Error('В схеме нет регионов.');
  return {blocks,names,min,max,format};
}
