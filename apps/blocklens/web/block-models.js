const directions = ['east','west','up','down','south','north'];
const uvCorners = [[0,1],[1,1],[1,0],[0,0]];
function blockModel(state) {
  const [id, properties = ''] = state.replace(/\]$/, '').split('[');
  if (id.includes(':') && !id.startsWith('minecraft:')) return [];
  const name = id.replace(/^minecraft:/,'');
  const spec = blockAssets.states[name];
  if (!spec) return [];
  const values = Object.fromEntries(properties.split(',').filter(Boolean).map(pair => pair.split('=')));
  function matches(conditions) {
    if (!conditions) return true;
    return Object.entries(conditions).every(([key, value]) => {
      if (key === 'OR') return value.some(matches);
      if (key === 'AND') return value.every(matches);
      return String(value).split('|').includes(values[key]);
    });
  }
  let choices;
  if (spec.variants) {
    const variants = Object.entries(spec.variants);
    const selected = variants.find(([key]) => matches(Object.fromEntries(key.split(',').filter(Boolean).map(pair => pair.split('=')))));
    choices = [(selected ?? variants[0])?.[1]];
  } else {
    choices = spec.multipart.filter(part => matches(part.when)).map(part => part.apply);
  }
  return choices.flatMap(choice => {
    const variant = Array.isArray(choice) ? choice[0] : choice;
    if (!variant) return [];
    const elements = blockAssets.baked[variant.model.replace(/^(minecraft:)?block\//,'')];
    const rotation = new THREE.Euler(-(variant.x || 0)*Math.PI/180,-(variant.y || 0)*Math.PI/180,0,'YXZ');
    return (elements ?? []).map(element => ({...element, variantRotation:rotation}));
  });
}

function faceUV(face, cornerIndex, bounds) {
  const [tile, uv, rotation] = face;
  const [u0,v0,u1,v1] = uv ?? bounds;
  const [u,v] = uvCorners[(cornerIndex + (rotation || 0)/90) % 4];
  return [
    (tile % 64 * 16 + THREE.MathUtils.clamp(u ? u1 : u0,.02,15.98))/1024,
    1 - (Math.floor(tile/64)*16 + THREE.MathUtils.clamp(v ? v1 : v0,.02,15.98))/1024
  ];
}

function implicitUV(direction, [x,y,z], [X,Y,Z]) {
  return [
    [16-Z,16-Y,16-z,16-y], [z,16-Y,Z,16-y],
    [x,z,X,Z], [x,16-Z,X,16-z],
    [x,16-Y,X,16-y], [16-X,16-Y,16-x,16-y]
  ][direction];
}

function elementTransform(element) {
  const {rotation} = element;
  const origin = rotation && new THREE.Vector3(...rotation.origin).multiplyScalar(1/16);
  const axis = rotation && new THREE.Vector3(Number(rotation.axis==='x'),Number(rotation.axis==='y'),Number(rotation.axis==='z'));
  const angle = rotation && rotation.angle*Math.PI/180;
  const scale = rotation?.rescale ? 1/Math.cos(angle) : 1;
  return point => {
    if (rotation) {
      point.sub(origin).applyAxisAngle(axis,angle);
      point.multiply(new THREE.Vector3(axis.x ? 1 : scale,axis.y ? 1 : scale,axis.z ? 1 : scale)).add(origin);
    }
    return point.subScalar(.5).applyEuler(element.variantRotation).addScalar(.5);
  };
}

function shortBlockName(state) {
  return state.split('[')[0].replace(/^minecraft:/,'');
}
function displayedBlockName(state) {
  return Object.hasOwn(blockNames,shortBlockName(state)) ? blockNames[shortBlockName(state)] : shortBlockName(state);
}
