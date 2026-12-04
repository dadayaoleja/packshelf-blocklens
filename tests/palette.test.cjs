const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const test = require('node:test');
const context = vm.createContext({Uint8Array,DataView,Uint32Array,WebAssembly,atob});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../apps/blocklens/web/palette-wasm.js'),'utf8'),context);
test('Rust palette matches the reference across packed boundaries',()=>{
for (const bits of [2,3,5,9,13,32]) {
  const count=140_001;
  const words=new BigUint64Array(Math.ceil(count*bits/64));
  const mask=(1n<<BigInt(bits))-1n;
  const value=i=>BigInt(Math.imul(i,271056373))&mask;
  for(let i=0;i<count;i++){
    const shift=i*bits%64, word=Math.floor(i*bits/64);
    words[word]|=value(i)<<BigInt(shift);
    if(shift+bits>64) words[word+1]|=value(i)>>BigInt(64-shift);
  }
  const bytes=new DataView(new ArrayBuffer(words.length*8));
  words.forEach((v,i)=>bytes.setBigUint64(i*8,v));
  Object.assign(context,{bytes,bits,count});
  const read=vm.runInContext('createRustPaletteReader(bytes,bits,count)',context);
  assert.ok(read);
  for(let i=0;i<count;i++) assert.equal(read(i),Number(value(i)));
}
});
