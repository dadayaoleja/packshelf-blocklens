
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const JSZip = require('../vendor/zip.js');

const zlib=require('node:zlib');
const n=(x,s=4)=>{const b=Buffer.alloc(s); b.writeIntBE(x,0,s);return b};
const str=s=>Buffer.concat([n(Buffer.byteLength(s),2),Buffer.from(s)]);
const c=(...pieces)=>Buffer.concat(pieces);
const t=(id,key,data)=>c(n(id,1),str(key),data);
const tag=(key,x)=>t(3,key,n(x));
const list=(key,type,...items)=>t(9,key,c(n(type,1),n(items.length),...items));
const arr=(key,...v)=>t(7,key,c(n(v.length),Buffer.from(v)));
const obj=(...tags)=>c(...tags,n(0,1));
const cp=(key,...tags)=>t(10,key,obj(...tags));
const dim=['Width','Height','Length'].map((key,i)=>t(2,key,n(i===0?2:1,2)));
const pal=cp('Palette',tag('minecraft:stone',0),tag('minecraft:air',1));
const state=name=>obj(t(8,'Name',str(name)));
const sample={
  'a.schematic':obj(...dim,arr('Blocks',1,0),arr('Data',0,0)),
  'a.schem':obj(...dim,tag('Version',2),pal,arr('BlockData',0,1)),
  'b.schem':obj(cp('Schematic',...dim,tag('Version',3),cp('Blocks',pal,arr('Data',0,1)))),
  'a.nbt':obj(list('size',3,n(2),n(1),n(1)),list('palette',10,state('minecraft:stone')),list('blocks',10,obj(tag('state',0),list('pos',3,n(1),n(0),n(0))))),
  'a.litematic':obj(cp('Regions',cp('foo',cp('Size',tag('x',-2),tag('y',1),tag('z',1)),cp('Position',tag('x',5),tag('y',0),tag('z',0)),list('BlockStatePalette',10,state('minecraft:air'),state('minecraft:stone')),t(12,'BlockStates',c(n(1),Buffer.from([0,0,0,0,0,0,0,4]))))))
};
const files=Object.entries(sample).map(([name,value],i)=>[name,(i===3?x=>x:i===1?zlib.deflateSync:zlib.gzipSync)(c(n(10,1),str(''),value)).toString('base64')]);

const root=path.join(__dirname,'../apps/blocklens/web');
const context=vm.createContext({JSZip,Uint8Array,Uint32Array,DataView,TextDecoder,Blob,File,DecompressionStream,WebAssembly,atob});
for (const name of ['palette-wasm.js','formats.js','scheme-archive.js']) {
  vm.runInContext(fs.readFileSync(path.join(root,name),'utf8'),context);
}
const decode=vm.runInContext('decodeFile',context);
const parse=vm.runInContext('parseModel',context);
const listArchive=vm.runInContext('listSchemes',context);
const extract=vm.runInContext('extractScheme',context);
test('parses all supported NBT formats and compression wrappers',async()=>{
  for (const [name,bytes] of files) {
    const model=parse(await decode(new File([Buffer.from(bytes,'base64')],name)));
    assert.equal(model.blocks.size,1,name);
    if (name.endsWith('.litematic')) assert.ok(model.blocks.has('5,0,0'));
  }
});
test('opens a nested scheme from ZIP and ignores unrelated files',async()=>{
  const zip=new JSZip();
  const [name,bytes]=files[0];
  zip.file('builds/'+name,Buffer.from(bytes,'base64'));
  zip.file('README.txt','Synthetic archive');
  const entries=await listArchive(new File([await zip.generateAsync({type:'uint8array'})],'fixtures.zip'));
  assert.equal(entries.length,1);
  assert.equal(parse(await decode(await extract(entries[0]))).blocks.size,1);
});
test('reads sparse structures over eight million cells',()=>{
  const model=parse({size:[201,201,201],palette:[{Name:'minecraft:stone'}],blocks:[{pos:[200,200,200],state:0}]});
  assert.equal(model.blocks.size,1);
});
