function schemeLibrary(onOpen) {
  const request = indexedDB.open('blocklens-library',1);
  request.onupgradeneeded = () => request.result.createObjectStore('schemes',{keyPath:'id',autoIncrement:true});
  const ready = new Promise((resolve,reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const list = byId('libraryList'), message = byId('libraryStatus');
  let active;
  async function transact(mode, operation) {
    const db = await ready;
    return new Promise((resolve,reject) => {
      const transaction = db.transaction('schemes',mode);
      const result = operation(transaction.objectStore('schemes'));
      transaction.oncomplete = () => resolve(result.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }
  function report(error) { message.textContent = 'Ошибка библиотеки. ' + error.message; }
  async function refresh() {
    const items = await transact('readonly', store => store.getAll());
    items.sort((a,b) => Number(b.pinned)-Number(a.pinned) || b.saved-a.saved);
    list.replaceChildren();
    message.textContent = items.length ? '' : 'Загруженные схемы появятся здесь.';
    for (const item of items) {
      const row = document.createElement('li');
      const open = document.createElement('button'), pin = document.createElement('button');
      open.textContent = item.name;
      open.title = item.name;
      open.toggleAttribute('aria-current',item.id === active);
      open.onclick = () => {
        active = item.id;
        onOpen(new File([item.file],item.name,{lastModified:item.modified}),false);
        refresh().catch(report);
      };
      pin.textContent = item.pinned ? '★' : '☆';
      pin.setAttribute('aria-label', (item.pinned?'Открепить ':'Закрепить ') + item.name);
      pin.setAttribute('aria-pressed',String(item.pinned));
      pin.onclick = async () => {
        item.pinned = !item.pinned;
        try { await transact('readwrite',store => store.put(item)); await refresh(); } catch (error) { report(error); }
      };
      row.append(open,pin);
      list.append(row);
    }
  }
  async function migrate() {
    if (location.hostname !== 'blocklens.localhost') return;
    const manifest = await fetch('/migration/index.json');
    if (manifest.status === 404) return;
    if (!manifest.ok) throw Error('Не удалось прочитать список для переноса.');
    const items = await manifest.json();
    for (const [index,item] of items.entries()) {
      const id = 'electron-' + item.id;
      if (await transact('readonly',store => store.get(id))) continue;
      const response = await fetch('/migration/' + index + '.bin');
      if (!response.ok) throw Error('Не удалось перенести ' + item.name);
      const file = await response.blob();
      if (file.size !== item.size) throw Error('Файл переноса неполный: ' + item.name);
      await transact('readwrite',store => store.put({
        id,file,name:item.name,modified:item.modified,saved:item.saved,pinned:item.pinned
      }));
    }
  }
  migrate().then(refresh).catch(report);
  return {
    async remember(file) {
      try {
        const items = await transact('readonly',store => store.getAll());
        const item = items.find(item => item.name===file.name && item.file.size===file.size && item.modified===file.lastModified);
        active = item?.id ?? await transact('readwrite',store => store.add({
          file,name:file.name,modified:file.lastModified,saved:Date.now(),pinned:false
        }));
        await refresh();
      } catch (error) { report(error); }
    }
  };
}
