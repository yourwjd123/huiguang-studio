// Local artwork, prompts and job metadata. Keys and API credentials are never
// passed to the storage layer.
let opening
function open() {
  if (!opening)
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open('huiguang', 2)
      req.onupgradeneeded = () => {
        for (const name of ['art', 'jobs', 'history', 'hiddenFiles'])
          if (!req.result.objectStoreNames.contains(name))
            req.result.createObjectStore(name, { keyPath: 'id' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  return opening
}

async function transaction(name, op, write = false) {
  const conn = await open()
  return new Promise((resolve, reject) => {
    const tx = conn.transaction(name, write ? 'readwrite' : 'readonly')
    const req = op(tx.objectStore(name))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(tx.error)
  })
}

export const db = {
  all: (name) => transaction(name, (s) => s.getAll()),
  put: (name, record) => transaction(name, (s) => s.put(record), true),
  remove: (name, id) => transaction(name, (s) => s.delete(id), true)
}
