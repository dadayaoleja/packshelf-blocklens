const byId = id => document.getElementById(id);
const stage = byId('stage'), layer = byId('layer'), status = byId('status');
const colorNames = {
  white:0xe9e9e4,orange:0xe88d35,magenta:0xc053ba,light_blue:0x50abd1,yellow:0xe9c53c,lime:0x8bc72e,
  pink:0xe993ac,gray:0x535b60,light_gray:0xa9aba8,cyan:0x2d9d9f,purple:0x834bbb,blue:0x414fae,
  brown:0x795136,green:0x586f2e,red:0xb04437,black:0x27262b
};
function blockColor(state) {
  const name = state.split('[')[0].split(':').pop();
  for (const [dye, color] of Object.entries(colorNames).sort(([a],[b]) => b.length-a.length)) {
    if (name.startsWith(dye + '_') && /wool|concrete|glass|terracotta|carpet/.test(name)) return color;
  }
  const rules = [
    [/water|ice/,0x519bda], [/lava|magma/,0xe67025], [/grass_block|leaves|moss|vine|grass/,0x78a54e],
    [/deepslate|blackstone|basalt|obsidian/,0x484751], [/stone_brick|cobblestone|andesite|stone|gravel/,0x8b9094],
    [/sand|end_stone/,0xdac28c], [/brick|terracotta|netherrack/,0xac6454], [/glass/,0x9bd5dc],
    [/snow|quartz|calcite|diorite|iron_block/,0xe7e6dc], [/spruce|dark_oak|mangrove/,0x7d5235],
    [/birch|bamboo/,0xd7bd7b], [/cherry/,0xdd9c9b], [/planks|fence|oak|wood|log|chest/,0xb68b55],
    [/dirt|mud|soul_sand/,0x84634a], [/prismarine|diamond_block|warped/,0x59aba1],
    [/gold|glowstone|lantern|torch/,0xf0b44e], [/purpur|amethyst/,0xa877ba]
  ];
  for (const [pattern,color] of rules) if (pattern.test(name)) return color;
  let hash = 0;
  for (const character of name) hash = Math.imul(hash, 31) + character.charCodeAt(0) | 0;
  return new THREE.Color().setHSL((hash >>> 0)%360/360,.30,.53).getHex();
}

const faces = [
  [[1,0,0],[[1,0,1],[1,0,0],[1,1,0],[1,1,1]],.83],
  [[-1,0,0],[[0,0,0],[0,0,1],[0,1,1],[0,1,0]],.77],
  [[0,1,0],[[0,1,1],[1,1,1],[1,1,0],[0,1,0]],1],
  [[0,-1,0],[[0,0,0],[1,0,0],[1,0,1],[0,0,1]],.53],
  [[0,0,1],[[0,0,1],[1,0,1],[1,1,1],[0,1,1]],.90],
  [[0,0,-1],[[1,0,0],[0,0,0],[0,1,0],[1,1,0]],.69],
];
const cube = [[0,0,0,1,1,1]];
function shape(state) {
  if (/_slab(?:\[|$)/.test(state) && !state.includes('type=double')) {
    return state.includes('type=top') ? [[0,.5,0,1,1,1]] : [[0,0,0,1,.5,1]];
  }
  if (/_stairs(?:\[|$)/.test(state) && !/shape=(inner|outer)/.test(state)) {
    const top = state.includes('half=top'), low = top ? 0 : .5, high = top ? .5 : 1;
    const base = [0,top ? .5 : 0,0,1,top ? 1 : .5,1];
    if (state.includes('facing=west')) return [base,[0,low,0,.5,high,1]];
    if (state.includes('facing=east')) return [base,[.5,low,0,1,high,1]];
    if (state.includes('facing=south')) return [base,[0,low,.5,1,high,1]];
    return [base,[0,low,0,1,high,.5]];
  }
  if (/_carpet(?:\[|$)|redstone_wire/.test(state)) return [[0,0,0,1,.0625,1]];
  if (/:torch(?:\[|$)|:soul_torch|:redstone_torch/.test(state)) return [[.43,0,.43,.57,.65,.57]];
  return cube;
}

const shapeCache = new WeakMap();
function buildGeometry(data, cut, keys = data.blocks.keys()) {
  const batches = [];
  let positions = [], shades = [], uvs = [], indices = [], translucentIndices = [];
  function flush() {
    if (!positions.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(shades,3));
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
    geometry.setIndex(indices.concat(translucentIndices));
    if (indices.length) geometry.addGroup(0,indices.length,0);
    if (translucentIndices.length) geometry.addGroup(indices.length,translucentIndices.length,1);
    batches.push(geometry);
    positions = []; shades = []; uvs = []; indices = []; translucentIndices = [];
  }
  let shapes = shapeCache.get(data);
  if (!shapes || shapes.prepared.length !== data.names.length) {
    const colors = data.names.map(name => new THREE.Color(blockColor(name)));
    const models = data.names.map(name => {
      const elements = blockModel(name);
      if (elements.length) return elements;
      const block = name.split('[')[0].replace(/^minecraft:/,'');
      const texture = blockAssets.textures[({water:'water_still',lava:'lava_still'})[block] ?? block];
      return shape(name).map(box => ({
        from:box.slice(0,3).map(n => n*16), to:box.slice(3).map(n => n*16),
        variantRotation:new THREE.Euler(), faces:Object.fromEntries(directions.map(dir => [dir,[texture ?? 4095]]))
      }));
    });
    const opaque = models.map(elements => elements.some(element =>
      !element.rotation && element.from.every(n => n===0) && element.to.every(n => n===16) &&
      directions.every(dir => blockAssets.opaque[element.faces[dir]?.[0]])));
    const position = new THREE.Vector3(), normal = new THREE.Vector3();
    const grass = new THREE.Color('#91bd59'), leaves = new THREE.Color('#77a645');
    const translucent = data.names.map(name => /(?:glass|ice|water|slime_block|honey_block)(?:\[|$)/.test(name) && !/packed_ice|blue_ice/.test(name));
    const prepared = models.map((elements, id) => elements.flatMap(element => {
      const transform = elementTransform(element);
      return directions.flatMap((direction, index) => {
        const face = element.faces[direction];
        if (!face) return [];
        const [axis,corners] = faces[index];
        normal.set(...axis).applyEuler(element.variantRotation).round();
        const neighbor = normal.toArray();
        const light = faces.find(([delta]) => delta.every((value,i) => value === neighbor[i]))?.[2] ?? .85;
        const tint = face[0] === 4095 ? colors[id] : face[3] == null ? null : /leaves|vine/.test(data.names[id]) ? leaves : grass;
        const shade = tint ? [tint.r*light,tint.g*light,tint.b*light] : [light,light,light];
        const overlay = face[0] === blockAssets.textures.grass_block_side_overlay;
        const points = corners.map((corner, c) => {
          position.set(...corner.map((end,j) => (end ? element.to[j] : element.from[j])/16));
          transform(position);
          if (overlay) position.addScaledVector(normal,.001);
          return [position.toArray(),faceUV(face,c,implicitUV(index,element.from,element.to))];
        });
        return [{points,shade,neighbor,cull:!!face[4]}];
      });
    }));
    shapes = {opaque,translucent,prepared};
    shapeCache.set(data,shapes);
  }
  const {opaque,translucent,prepared} = shapes;
  const center = data.min.map((n,i) => n + (data.max[i]-n)/2);
  for (const key of keys) {
    const id = data.blocks.get(key);
    if (id === undefined) continue;
    const [x,y,z] = key.split(',').map(Number);
    if (y > cut) continue;
    for (const {points,shade,neighbor:[dx,dy,dz],cull} of prepared[id]) {
      if (cull && y+dy <= cut) {
        const adjacent = data.blocks.get([x+dx,y+dy,z+dz].join(','));
        if (opaque[adjacent] || (adjacent === id && /glass|ice/.test(data.names[id]))) continue;
      }
      if (positions.length >= 12*16_000) flush();
      const start = positions.length/3;
      for (const [[a,b,c],uv] of points) {
        positions.push(x-center[0]+a,y-center[1]+b,z-center[2]+c);
        uvs.push(...uv);
        shades.push(...shade);
      }
      const faceIndices = translucent[id] ? translucentIndices : indices;
      faceIndices.push(start,start+1,start+2,start,start+2,start+3);
    }
  }
  flush();
  return batches;
}

let renderer;
try {
  renderer = new THREE.WebGLRenderer({antialias:true});
} catch {
  status.textContent = 'Для просмотра нужен браузер с включённым WebGL.';
  status.dataset.error = '';
  byId('open').disabled = true;
  byId('reset').disabled = true;
  byId('zoomIn').disabled = true;
  byId('zoomOut').disabled = true;
  layer.disabled = true;
}
if (renderer) runViewer(renderer);

function runViewer(renderer) {
  document.documentElement.style.setProperty('--block-atlas', `url("${blockAtlas}")`);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d0e0f);
  const perspective = new THREE.PerspectiveCamera(42,1,.01,10000);
  const orthographic = new THREE.OrthographicCamera(-1,1,1,-1,.01,10000);
  let camera = perspective;
  byId('projection').onclick = () => {
    camera = camera === perspective ? orthographic : perspective;
    byId('projection').setAttribute('aria-pressed',String(camera === orthographic));
    draw();
  };
  byId('gridToggle').onclick = () => {
    if (!grid) return;
    grid.visible = !grid.visible;
    byId('gridToggle').setAttribute('aria-pressed',String(grid.visible));
    draw();
  };
  let textureReady = false;
  const atlas = new THREE.TextureLoader().load(blockAtlas, () => {
    textureReady = true;
    draw();
  }, undefined, () => report('Не удалось загрузить текстуры блоков.',true));
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.magFilter = THREE.NearestFilter;
  atlas.minFilter = THREE.NearestFilter;
  atlas.generateMipmaps = false;
  const material = new THREE.MeshBasicMaterial({vertexColors:true,map:atlas,alphaTest:.12,side:THREE.DoubleSide});
  const translucentMaterial = material.clone();
  translucentMaterial.transparent = true;
  translucentMaterial.depthWrite = false;
  translucentMaterial.side = THREE.FrontSide;
  const mesh = new THREE.Group();
  scene.add(mesh);
  let grid, data, loadId = 0;
  let archiveEntries = [];
  const archivePicker = byId('archivePicker'), archiveEntry = byId('archiveEntry');
  let yaw = .75, pitch = .53, distance = 10;
  const target = new THREE.Vector3();
  let frame = 0;
  function setRenderQuality() {
    const fast = byId('fastMode').getAttribute('aria-pressed') === 'true';
    renderer.setPixelRatio(Math.min(devicePixelRatio,fast ? 1 : 2));
    draw();
  }
  byId('fastMode').onclick = () => {
    const fast = byId('fastMode').getAttribute('aria-pressed') === 'true';
    byId('fastMode').setAttribute('aria-pressed',String(!fast));
    localStorage.setItem('blocklens-fast-mode',String(!fast));
    setRenderQuality();
  };
  byId('fastMode').setAttribute('aria-pressed',String(localStorage.getItem('blocklens-fast-mode') === 'true'));
  setRenderQuality();
  stage.prepend(renderer.domElement);
  function draw() {
    if (frame || !textureReady) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const {clientWidth:w,clientHeight:h} = stage;
      if (!w || !h) return;
      if (canvas.clientWidth !== w || canvas.clientHeight !== h || canvas.style.width === '') {
        renderer.setSize(w,h,true);
      }
      camera.aspect = w/h;
      if (camera === orthographic) {
        const height = distance*Math.tan(THREE.MathUtils.degToRad(perspective.fov/2));
        camera.top = height;
        camera.bottom = -height;
        camera.right = height*w/h;
        camera.left = -camera.right;
      }
      camera.far = Math.max(1000,distance*6);
      camera.near = Math.max(.005,distance/2000);
      camera.position.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch))
        .multiplyScalar(distance).add(target);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      renderer.render(scene,camera);
    });
  }
  new ResizeObserver(draw).observe(stage);
  function reset() {
    if (!data) return;
    const dims = data.max.map((n,i) => n-data.min[i]);
    const aspect = Math.min(1,stage.clientWidth/Math.max(1,stage.clientHeight));
    distance = Math.hypot(...dims)*1.6/Math.max(.15,aspect);
    yaw = .75;
    pitch = .53;
    target.set(0,0,0);
    draw();
  }
  let pointer;
  const canvas = renderer.domElement;
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('pointerdown', event => {
    if (pointer || ![0,1,2].includes(event.button)) return;
    pointer = {id:event.pointerId,x:event.clientX,y:event.clientY,pan:event.button !== 0 || event.shiftKey};
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (pointer?.id !== event.pointerId) return;
    const dx = event.clientX-pointer.x, dy = event.clientY-pointer.y;
    pointer.x=event.clientX; pointer.y=event.clientY;
    if (pointer.pan) {
      const scale = distance/Math.max(1,stage.clientHeight);
      target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0),-dx*scale);
      target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,1),dy*scale);
    } else {
      yaw -= dx*.008;
      pitch = THREE.MathUtils.clamp(pitch+dy*.008,-1.54,1.54);
    }
    draw();
  });
  canvas.addEventListener('lostpointercapture', () => {pointer = undefined;});
  function zoom(factor) {
    distance = THREE.MathUtils.clamp(distance*factor,.3,1e10);
    draw();
  }
  byId('zoomIn').onclick = () => zoom(.8);
  byId('zoomOut').onclick = () => zoom(1.25);
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    zoom(Math.exp(THREE.MathUtils.clamp(event.deltaY,-150,150)*.002));
  },{passive:false});
  const chunkSize = 16;
  let chunks = new Map(), chunkMeshes = new Map(), counts = new Map();
  function chunkKey(x,y,z) {
    return [x,y,z].map(n => Math.floor(n/chunkSize)).join(',');
  }
  function updateChunk(key, cut) {
    for (const child of chunkMeshes.get(key) ?? []) {
      mesh.remove(child);
      child.geometry.dispose();
    }
    const keys = chunks.get(key);
    const children = keys ? buildGeometry(data,cut,keys).map(batch => new THREE.Mesh(batch,[material,translucentMaterial])) : [];
    if (children.length) {
      chunkMeshes.set(key,children);
      mesh.add(...children);
    } else chunkMeshes.delete(key);
  }
  function updateVisibleLayers(previous, cut) {
    // At the cut plane, the top face of a block can become visible even if the block stays.
    const bottomChunk = Math.floor(Math.min(previous,cut)/chunkSize);
    const topChunk = Math.floor(Math.max(previous,cut)/chunkSize);
    for (const key of chunks.keys()) {
      const y = Number(key.split(',')[1]);
      if (y >= bottomChunk && y <= topChunk) updateChunk(key,cut);
    }
    draw();
  }
  function rebuildChunks(cut) {
    for (const key of chunks.keys()) updateChunk(key,cut);
    draw();
  }
  function discardGeometry() {
    for (const child of mesh.children) child.geometry.dispose();
    mesh.clear();
    chunkMeshes.clear();
  }
  let sortedCounts = [];
  function present(model, name) {
    const cut = model.max[1]-1;
    discardGeometry();
    data = model;
    chunks = new Map();
    counts = new Map();
    for (const [key,id] of data.blocks) {
      const region = chunkKey(...key.split(',').map(Number));
      if (!chunks.has(region)) chunks.set(region,new Set());
      chunks.get(region).add(key);
      counts.set(id,(counts.get(id)||0)+1);
    }
    const dims = data.max.map((n,i) => n-data.min[i]);
    byId('title').textContent = name;
    byId('details').textContent = dims.join(' × ') + ' · ' + data.blocks.size.toLocaleString('ru') + ' блоков';
    layer.min = data.min[1];
    layer.max = cut;
    layer.value = cut;
    layer.disabled = dims[1] < 2;
    byId('layerValue').textContent = cut;
    sortedCounts = [...counts].sort((a,b) => b[1]-a[1]);
    byId('blockSearch').value = '';
    renderMaterials();
    if (grid) {
      scene.remove(grid);
      grid.geometry.dispose();
      grid.material.dispose();
    }
    const size = Math.max(dims[0],dims[2],8)+4;
    grid = new THREE.GridHelper(size,Math.min(size,64),0x484644,0x27292c);
    grid.position.y = -dims[1]/2-.01;
    grid.visible = byId('gridToggle').getAttribute('aria-pressed') === 'true';
    scene.add(grid);
    rebuildChunks(cut);
    reset();
  }
  function renderMaterials() {
    const query = byId('blockSearch').value.trim().toLowerCase();
    const filtered = sortedCounts.filter(([id]) => !query || data.names[id].toLowerCase().includes(query) || displayedBlockName(data.names[id]).toLowerCase().includes(query));
    const list = byId('materials');
    list.replaceChildren();
    for (const [id,count] of filtered.slice(0,200)) {
      const li = document.createElement('li'), swatch = document.createElement('span'), quantity = document.createElement('span');
      swatch.className = 'swatch';
      const state = data.names[id], name = shortBlockName(state);
      const elements = blockModel(state);
      const face = elements.find(element => element.faces.south)?.faces.south ?? elements.find(element => element.faces.up)?.faces.up;
      const tile = face?.[0] ?? blockAssets.textures[({water:'water_still',lava:'lava_still'})[name] ?? name];
      if (Number.isInteger(tile)) {
        swatch.classList.add('textured');
        swatch.style.backgroundPosition = '-' + (tile % 64*16) + 'px -' + (Math.floor(tile/64)*16) + 'px';
      } else {
        swatch.style.backgroundColor = '#' + blockColor(state).toString(16).padStart(6,'0');
      }
      quantity.className = 'count';
      quantity.textContent = count.toLocaleString('ru');
      li.title = displayedBlockName(data.names[id]) + ' · ' + data.names[id];
      li.append(swatch, displayedBlockName(data.names[id]), quantity);
      list.append(li);
    }
    if (filtered.length > 200 || !filtered.length) {
      const li = document.createElement('li');
      li.textContent = filtered.length ? 'Показано 200 из ' + filtered.length + ' состояний блоков' : 'Блоки не найдены';
      list.append(li);
    }
  }
  byId('blockSearch').oninput = renderMaterials;
  function report(message,error=false) {
    status.textContent = message;
    status.toggleAttribute('data-error',error);
  }
  const library = schemeLibrary(load);
  async function showFile(file, id) {
    const root = await decodeFile(file);
    if (id !== loadId) return false;
    const model = parseModel(root);
    present(model,file.name);
    report(model.format + (model.blocks.size ? '' : ' · Видимых блоков нет'));
    return true;
  }
  function reportLoadError(error, id) {
    if (id === loadId) report(error instanceof RangeError ? 'Неполный NBT или слишком большой массив блоков.' : 'Ошибка чтения. ' + error.message,true);
  }
  async function showArchiveEntry(entry, id) {
    report('Извлечение схемы из ZIP…');
    const file = await extractScheme(entry);
    if (id === loadId) return showFile(file,id);
  }
  archiveEntry.onchange = () => {
    const entry = archiveEntries[Number(archiveEntry.value)];
    if (!entry) return;
    const id = ++loadId;
    showArchiveEntry(entry,id).catch(error => reportLoadError(error,id));
  };
  async function load(file, remember = true) {
    if (!file) return;
    const id = ++loadId;
    archiveEntries = [];
    archiveEntry.replaceChildren();
    archivePicker.hidden = true;
    report('Чтение файла…');
    try {
      if (!/\.zip$/i.test(file.name)) {
        if (/\.(rar|7z)$/i.test(file.name)) throw Error('Поддерживаются архивы ZIP.');
        if (await showFile(file,id) && remember) await library.remember(file);
        return;
      }
      const entries = await listSchemes(file);
      if (id !== loadId) return;
      archiveEntries = entries;
      byId('archiveLabel').textContent = 'Схемы в ZIP · ' + entries.length;
      archiveEntry.replaceChildren(...entries.map((entry,index) => new Option(entry.name,String(index))));
      archivePicker.hidden = false;
      if (await showArchiveEntry(entries[0],id) && remember) await library.remember(file);
    } catch (error) {
      reportLoadError(error,id);
    }
  }
  window.addEventListener('message', event => {
    if (window.parent === window || event.source !== window.parent) return;
    if (event.data?.type === 'blocklens-open' && event.data.file instanceof File) load(event.data.file);
  });
  if (window.parent !== window) window.parent.postMessage({type:'blocklens-ready'},'*');
  byId('open').onclick = () => byId('picker').click();
  byId('picker').onchange = event => {
    load(event.target.files[0]);
    event.target.value = '';
  };
  byId('reset').onclick = reset;
  layer.onchange = () => {
    const cut = Number(layer.value);
    try {
      updateVisibleLayers(Number(byId('layerValue').textContent),cut);
      byId('layerValue').textContent = cut;
      report(data.format);
    } catch (error) {
      layer.value = byId('layerValue').textContent;
      report(error.message,true);
    }
  };
  window.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    stage.classList.add('drag');
  });
  window.addEventListener('dragleave', event => {
    if (!event.relatedTarget) stage.classList.remove('drag');
  });
  window.addEventListener('drop', event => {
    event.preventDefault();
    stage.classList.remove('drag');
    load(event.dataTransfer.files[0]);
  });
  const demo = {min:[0,0,0],max:[13,9,13],format:'Демонстрационная модель',
    names:['grass_block','stone_bricks','spruce_planks','orange_terracotta','light_blue_stained_glass','oak_leaves','oak_log'],
    blocks:new Map()};
  const set = (x,y,z,id) => demo.blocks.set([x,y,z].join(','),id);
  for (let x=0;x<13;x++) for (let z=0;z<13;z++) set(x,0,z,0);
  for (let x=3;x<=9;x++) for (let z=4;z<=9;z++) {
    set(x,1,z,1);
    if (x===3 || x===9 || z===4 || z===9) for (let y=2;y<=4;y++) {
      if (z===9 && x===6 && y<4) continue;
      set(x,y,z,y===3 && (x===3 || x===9 || x===5 || x===7) ? 4 : 2);
    }
  }
  for (let y=5;y<=8;y++) for (let x=y-3;x<=15-y;x++) {
    if (x===y-3 || x===15-y || y===5) for (let z=3;z<=10;z++) set(x,y,z,3);
  }
  for (let y=1;y<=4;y++) set(1,y,2,6);
  for (let x=0;x<=2;x++) for (let z=1;z<=3;z++) for (let y=4;y<=5;y++) set(x,y,z,5);
  for (let z=9;z<=12;z++) set(6,0,z,1);
  present(demo,'Демонстрационная модель');
}
