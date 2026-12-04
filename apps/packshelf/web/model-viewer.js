'use strict';

window.PackModel = (() => {
  const T = window.THREE;
  let thumbnailRenderer;
  const idOf = (value, namespace = 'minecraft') => {
    if (typeof value !== 'string' || !/^(?:[a-z0-9_.-]+:)?[a-z0-9_./-]+$/i.test(value)) return null;
    return value.includes(':') ? value.split(':') : [namespace, value];
  };
  const toRadians = T.MathUtils.degToRad;
  const vec = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  const directions = {
    down:  {vertices:[4,0,1,5], uv:(x,y,z,X,Y,Z) => [x,16-Z,X,16-z]},
    up:    {vertices:[2,6,7,3], uv:(x,y,z,X,Y,Z) => [x,z,X,Z]},
    north: {vertices:[3,1,0,2], uv:(x,y,z,X,Y,Z) => [16-X,16-Y,16-x,16-y]},
    south: {vertices:[6,4,5,7], uv:(x,y,z,X,Y,Z) => [x,16-Y,X,16-y]},
    west:  {vertices:[2,0,4,6], uv:(x,y,z,X,Y,Z) => [z,16-Y,Z,16-y]},
    east:  {vertices:[7,5,1,3], uv:(x,y,z,X,Y,Z) => [16-Z,16-Y,16-z,16-y]}
  };

  function choices(json, namespace) {
    const entries = [];
    function visit(value, label, depth) {
      if (!value || depth > 20 || entries.length >= 160) return;
      const type = value.type?.split(':').at(-1);
      if (type === 'model' || type === 'special') {
        const ref = idOf(type === 'model' ? value.model : value.base, namespace);
        if (ref) entries.push({refs:[ref],label,tints:[value.tints]});
      } else if (type === 'composite') {
        const start = entries.length;
        for (const model of value.models || []) visit(model,label,depth+1);
        const parts = entries.splice(start);
        if (parts.length) entries.push({refs:parts.flatMap(part => part.refs),tints:parts.flatMap(part => part.tints),label});
      } else {
        for (const item of value.entries || []) visit(item.model,'Порог '+item.threshold,depth+1);
        for (const item of value.cases || []) visit(item.model,String(item.when),depth+1);
        visit(value.onTrue,'Условие выполнено',depth+1);
        visit(value.onFalse,'Условие не выполнено',depth+1);
        visit(value.fallback,'По умолчанию',depth+1);
      }
    }
    if (typeof json.model === 'object') visit(json.model,'Модель',0);
    else {
      entries.push({refs:[],label:'Основная модель'});
      for (const item of (json.overrides || []).slice(0,159)) {
        const ref = idOf(item.model,namespace);
        if (ref) entries.push({refs:[ref],label:Object.entries(item.predicate || {}).map(([key,value]) => key+' '+value).join(', ')});
      }
    }
    return entries;
  }

  function builtin(name) {
    if (/^(item\/(generated|handheld|handheld_rod|template_music_disc)|builtin\/generated)$/.test(name)) return {generated:true};
    const cube = textures => ({
      elements:[{from:[0,0,0],to:[16,16,16],faces:Object.fromEntries(
        Object.entries(textures).map(([direction,texture]) => [direction,{texture}]))}]
    });
    const all = Object.fromEntries(Object.keys(directions).map(direction => [direction,'#all']));
    const sides = Object.fromEntries(Object.keys(directions).map(direction => [direction,'#side']));
    if (name === 'block/cube_all') return cube(all);
    if (name === 'block/cube') return cube(Object.fromEntries(Object.keys(directions).map(direction => [direction,'#'+direction])));
    if (name === 'block/cube_column') return cube({...sides,up:'#end',down:'#end'});
    if (name === 'block/cube_bottom_top') return cube({...sides,up:'#top',down:'#bottom'});
    if (name === 'block/cube_top') return cube({...sides,up:'#top'});
    return null;
  }

  async function resolveModel(json, namespace, read, notes, trail = new Set()) {
    let inherited = {};
    const ref = idOf(json.parent);
    if (ref && (!Array.isArray(json.elements) || json.elements.length || json.textures)) {
      const [ns,name] = ref;
      const key = ref.join(':');
      if (trail.has(key) || trail.size >= 32) throw new Error('Цикл или слишком длинная цепочка родительских моделей.');
      const parent = await read('assets/'+ns+'/models/'+name+'.json','json');
      if (parent) inherited = await resolveModel(parent,ns,read,notes,new Set([...trail,key]));
      else if (ns === 'minecraft' && builtin(name)) inherited = builtin(name);
      else notes.add('Родитель '+key);
    }
    return {...inherited,...json,namespace,textures:{...inherited.textures,...json.textures}};
  }

  function textureRef(value, textures, namespace) {
    const visited = new Set();
    while (typeof value === 'string' && value.startsWith('#')) {
      const key = value.slice(1);
      if (visited.has(key) || !Object.hasOwn(textures,key)) return null;
      visited.add(key);
      value = textures[key];
    }
    return idOf(value,namespace);
  }

  function faceUV(rect, rotation) {
    const [u0,v0,u1,v1] = rect.map(x => x/16);
    const corners = [[u0,1-v0],[u0,1-v1],[u1,1-v1],[u1,1-v0]];
    const step = ((Math.round((rotation || 0)/90)%4)+4)%4;
    return corners.map((_,i) => corners[(i+step)%4]);
  }

  function elementVertices(element) {
    const [x,y,z] = element.from;
    const [X,Y,Z] = element.to;
    const corners = [[x,y,z],[X,y,z],[x,Y,z],[X,Y,z],[x,y,Z],[X,y,Z],[x,Y,Z],[X,Y,Z]]
      .map(p => new T.Vector3(...p));
    const r = element.rotation;
    if (!r || !vec(r.origin)) return corners;
    const origin = new T.Vector3(...r.origin);
    if (['x','y','z'].includes(r.axis) && Number.isFinite(r.angle)) {
      const axis = new T.Vector3();
      axis[r.axis] = 1;
      const angle = toRadians(r.angle);
      const scale = new T.Vector3(1,1,1);
      if (r.rescale) {
        scale.setScalar(1/Math.max(.1,Math.abs(Math.cos(angle))));
        scale[r.axis] = 1;
      }
      return corners.map(p => p.sub(origin).applyAxisAngle(axis,angle).multiply(scale).add(origin));
    }
    const angles = ['x','y','z'].map(axis => Number.isFinite(r[axis]) ? toRadians(r[axis]) : 0);
    const rotation = new T.Euler(...angles,'XYZ');
    return corners.map(p => p.sub(origin).applyEuler(rotation).add(origin));
  }

  function appendQuad(batch, points, uv) {
    const start = batch.xyz.length/3;
    for (let i=0; i<4; i++) {
      batch.xyz.push(...points[i]);
      batch.uv.push(...uv[i]);
    }
    batch.indices.push(start,start+1,start+2,start,start+2,start+3);
  }

  function spriteGeometry(batch, image, layer) {
    const low = 7.5 + layer*.012;
    const high = 8.5 + layer*.012;
    const full = faceUV([0,0,16,16],0);
    appendQuad(batch,[[0,16,high],[0,0,high],[16,0,high],[16,16,high]],full);
    appendQuad(batch,[[16,16,low],[16,0,low],[0,0,low],[0,16,low]],full.map(([u,v]) => [1-u,v]));
    if (!image) return;
    const canvas = document.createElement('canvas');
    const width = canvas.width = Math.min(64,image.width);
    const height = canvas.height = Math.min(64,image.height);
    const context = canvas.getContext('2d',{willReadFrequently:true});
    context.imageSmoothingEnabled = false;
    context.drawImage(image,0,0,width,height);
    const data = context.getImageData(0,0,width,height).data;
    const solid = (x,y) => x>=0 && y>=0 && x<width && y<height && data[(y*width+x)*4+3]>=128;
    for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
      if (!solid(x,y)) continue;
      const left = x*16/width, right = (x+1)*16/width;
      const top = 16-y*16/height, bottom = 16-(y+1)*16/height;
      const uv = Array.from({length:4},() => [(x+.5)/width,1-(y+.5)/height]);
      if (!solid(x-1,y)) appendQuad(batch,[[left,top,low],[left,bottom,low],[left,bottom,high],[left,top,high]],uv);
      if (!solid(x+1,y)) appendQuad(batch,[[right,top,high],[right,bottom,high],[right,bottom,low],[right,top,low]],uv);
      if (!solid(x,y-1)) appendQuad(batch,[[left,top,low],[left,top,high],[right,top,high],[right,top,low]],uv);
      if (!solid(x,y+1)) appendQuad(batch,[[left,bottom,high],[left,bottom,low],[right,bottom,low],[right,bottom,high]],uv);
    }
  }

  async function preview({container,json,namespace,choice,read,signal,thumbnail = false}) {
    const notes = new Set();
    const group = new T.Group();
    const batches = new Map();
    const maps = new Map();
    let renderer, observer, dispose;
    function cleanup() {
      observer?.disconnect();
      group.traverse(object => object.geometry?.dispose());
      for (const batch of batches.values()) batch.material.dispose();
      for (const map of maps.values()) map?.dispose();
      if (!thumbnail) {
        renderer?.dispose();
        renderer?.forceContextLoss();
      }
      signal.removeEventListener('abort',cleanup);
    }
    signal.addEventListener('abort',cleanup,{once:true});
    async function getBatch(ref, color = 0xffffff) {
      signal.throwIfAborted();
      const key = ref?.join(':') || '';
      const batchId = key+'|'+color;
      if (batches.has(batchId)) return batches.get(batchId);
      if (!maps.has(key)) {
        const path = ref ? 'assets/'+ref[0]+'/textures/'+ref[1].replace(/\.png$/,'')+'.png' : '';
        const image = path ? await read(path,'image') : null;
        signal.throwIfAborted();
        if (!image) notes.add(key ? 'Текстура '+key : 'Текстура грани');
        const map = image ? new T.Texture(image) : null;
        if (map) {
          map.colorSpace = T.SRGBColorSpace;
          map.magFilter = T.NearestFilter;
          map.minFilter = T.NearestFilter;
          map.generateMipmaps = false;
          map.needsUpdate = true;
        }
        maps.set(key,map);
      }
      const map = maps.get(key);
      const material = new T.MeshLambertMaterial({
        map,color:map ? color : 0xe251ae,alphaTest:.1,side:T.DoubleSide
      });
      const batch = {material,xyz:[],uv:[],indices:[]};
      batches.set(batchId,batch);
      return batch;
    }

    try {
      const models = [];
      if (choice.refs.length) for (const [index,ref] of choice.refs.entries()) {
        const model = await read('assets/'+ref[0]+'/models/'+ref[1]+'.json','json');
        if (model) models.push([model,ref[0],choice.tints?.[index]]);
        else notes.add('Модель '+ref.join(':'));
      }
      else models.push([json,namespace]);
      for (const [source,ns,tints] of models) {
        const model = await resolveModel(source,ns,read,notes);
        const tint = index => {
          const value = tints?.[index]?.value;
          if (Number.isInteger(value)) return value & 0xffffff;
          if (vec(value)) return new T.Color().setRGB(...value,T.SRGBColorSpace);
          return 0xffffff;
        };
        const elements = Array.isArray(model.elements) ? model.elements : [];
        if (elements.length > 4000) throw new Error('Модель содержит больше 4000 элементов.');
        for (const element of elements) {
          if (!vec(element?.from) || !vec(element.to)) continue;
          const positions = elementVertices(element);
          for (const [name,face] of Object.entries(element.faces || {})) {
            if (!Object.hasOwn(directions,name) || !face) continue;
            const {vertices,uv} = directions[name];
            const rect = Array.isArray(face.uv) && face.uv.length === 4 && face.uv.every(Number.isFinite)
              ? face.uv : uv(...element.from,...element.to);
            const ref = textureRef(face.texture,model.textures);
            const batch = await getBatch(ref,tint(face.tintindex));
            appendQuad(batch,vertices.map(index => positions[index]),faceUV(rect,face.rotation));
          }
        }
        if (!elements.length && (model.generated || !model.parent)) {
          for (let layer=0;layer<5;layer++) {
            if (!Object.hasOwn(model.textures,'layer'+layer)) continue;
            const ref = textureRef('#layer'+layer,model.textures);
            const batch = await getBatch(ref,tint(layer));
            spriteGeometry(batch,batch.material.map?.image,layer);
          }
        }
      }
      signal.throwIfAborted();
      for (const {material,xyz,uv,indices} of batches.values()) {
        if (!xyz.length) continue;
        const geometry = new T.BufferGeometry();
        geometry.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
        geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
        geometry.setIndex(indices);
        geometry.computeVertexNormals();
        group.add(new T.Mesh(geometry,material));
      }
      if (!group.children.length) throw new Error(notes.size ? [...notes].slice(0,4).join(' · ') : 'У модели нет геометрии для предпросмотра.');
      const bounds = new T.Box3().setFromObject(group).getBoundingSphere(new T.Sphere());
      if (!(bounds.radius > 0) || !Number.isFinite(bounds.radius)) throw new Error('Размеры модели некорректны.');
      group.position.copy(bounds.center).negate();
      renderer = thumbnail ? (thumbnailRenderer ??= new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true}))
        : new T.WebGLRenderer({alpha:true,antialias:true});
      if (!thumbnail) renderer.setPixelRatio(Math.min(2,devicePixelRatio));
      const scene = new T.Scene();
      const camera = new T.OrthographicCamera(-1,1,1,-1,.005,bounds.radius*18);
      const light = new T.DirectionalLight(0xffffff,1.8);
      light.position.set(3,7,5);
      scene.add(group,new T.AmbientLight(0xffffff,1.7),light);
      let yaw,pitch,zoom,drag;
      const draw = (width,height) => {
        if (!width || !height) return;
        const aspect = width/height;
        const view = bounds.radius*1.18/zoom;
        camera.left = -view*Math.max(1,aspect);
        camera.right = -camera.left;
        camera.top = view*Math.max(1,1/aspect);
        camera.bottom = -camera.top;
        camera.updateProjectionMatrix();
        camera.position.setFromSphericalCoords(bounds.radius*4,Math.PI/2-pitch,yaw);
        camera.lookAt(0,0,0);
        renderer.render(scene,camera);
      };
      if (thumbnail) {
        yaw = .65;
        pitch = .32;
        zoom = 1.08;
        renderer.setSize(224,144,false);
        draw(224,144);
        return renderer.domElement.toDataURL('image/png');
      }
      const canvas = renderer.domElement;
      canvas.tabIndex = 0;
      canvas.setAttribute('aria-label','3D модель. Стрелки вращают, плюс и минус меняют масштаб.');
      canvas.className = 'model-canvas';
      container.replaceChildren(canvas);
      const redraw = () => draw(container.clientWidth,container.clientHeight);
      const reset = () => { yaw = .65; pitch = .32; zoom = 1; redraw(); };
      const rotate = (x,y) => { yaw += x; pitch = T.MathUtils.clamp(pitch+y,-1.55,1.55); redraw(); };
      const scale = factor => { zoom = T.MathUtils.clamp(zoom*factor,.3,8); redraw(); };
      canvas.onpointerdown = event => {
        if (event.button !== 0 || drag) return;
        drag = {id:event.pointerId,x:event.clientX,y:event.clientY};
        canvas.setPointerCapture(event.pointerId);
      };
      canvas.onpointermove = event => {
        if (drag?.id !== event.pointerId) return;
        rotate((drag.x-event.clientX)*.012,(event.clientY-drag.y)*.012);
        drag = {id:event.pointerId,x:event.clientX,y:event.clientY};
      };
      canvas.onlostpointercapture = () => { drag = null; };
      canvas.addEventListener('wheel',event => {
        event.preventDefault();
        scale(Math.exp(-Math.sign(event.deltaY)*.15));
      },{passive:false});
      canvas.onkeydown = event => {
        const actions = {ArrowLeft:()=>rotate(-.14,0),ArrowRight:()=>rotate(.14,0),
          ArrowUp:()=>rotate(0,.14),ArrowDown:()=>rotate(0,-.14),'+':()=>scale(1.2),'-':()=>scale(1/1.2),Home:reset};
        if (!Object.hasOwn(actions,event.key)) return;
        event.preventDefault();
        actions[event.key]();
      };
      observer = new ResizeObserver(() => { renderer.setSize(container.clientWidth,container.clientHeight,false); redraw(); });
      observer.observe(container);
      renderer.setSize(container.clientWidth,container.clientHeight,false);
      reset();
      dispose = cleanup;
      return {reset,scale,notes:[...notes]};
    } finally {
      if (!dispose && !signal.aborted) cleanup();
    }
  }

  return {choices,preview};
})();
