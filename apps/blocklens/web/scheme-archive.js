const archiveLimit = 128 * 1024 * 1024;
const schemeExtension = /\.(schematic|schem|litematic|nbt)$/i;

async function listSchemes(file) {
  if (file.size > archiveLimit) throw Error('ZIP превышает лимит 128 МБ.');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const entries = zip.file(schemeExtension).filter(entry => !/(^|\/)__MACOSX\//.test(entry.name));
  if (!entries.length) throw Error('В ZIP нет файлов .schematic, .schem, .litematic или .nbt.');
  return entries.sort((a,b) => a.name.localeCompare(b.name,undefined,{numeric:true}));
}

function extractScheme(entry) {
  return new Promise((resolve,reject) => {
    const stream = entry.internalStream('uint8array');
    const chunks = [];
    let size = 0;
    stream.on('data', chunk => {
      size += chunk.length;
      if (size > archiveLimit) {
        stream.pause();
        reject(Error('Схема внутри ZIP превышает лимит 128 МБ.'));
        return;
      }
      chunks.push(chunk);
    }).on('error',reject).on('end',() => {
      resolve(new File(chunks,entry.name.split('/').pop()));
    }).resume();
  });
}
