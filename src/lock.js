// Очередь по ключу: действия с одним и тем же боссом, Пантеоном или героем идут по одному,
// чтобы два одновременных запроса не прошли проверку вместе. Сервер один, поэтому хватает памяти.
const tails = new Map();

export async function withLock(key, fn) {
  const prev = tails.get(key) || Promise.resolve();
  let release;
  const mine = new Promise((r) => { release = r; });
  tails.set(key, mine);
  await prev;
  try {
    return await fn();
  } finally {
    if (tails.get(key) === mine) tails.delete(key);
    release();
  }
}

export const lockCount = () => tails.size;
