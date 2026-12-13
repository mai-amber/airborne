const status = document.querySelector('#status');
const progress = document.querySelector('#progress');
const token = location.hash.slice(1);
const game = new URLSearchParams(location.search).get('play');
const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function openFile(path, label, key) {
  const response = await fetch(path, {credentials: 'omit', cache: path.endsWith('launch.bin') || path==='menu.bin' ? 'no-cache':'default', referrerPolicy: 'no-referrer'});
  if (!response.ok) throw new Error('download');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const algorithm = {name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: encoder.encode(label)};
  return crypto.subtle.decrypt(algorithm, key, bytes.subarray(12));
}

function showPage(html) {
  document.open();
  document.write(html);
  document.close();
}

async function unlock() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return;
  if (game && !['airborne', 'lantern-courier', 'pirate-ship'].includes(game)) {
    status.textContent = 'This game link is incomplete. Open the original private link.';
    return;
  }
  const raw = Uint8Array.from(atob(token.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  status.textContent = game ? 'Opening game…' : 'Opening games…';
  if (!game) {
    const menu = decoder.decode(await openFile('menu.bin', 'menu', key));
    showPage(menu.replaceAll('__PRIVATE_FRAGMENT__', '#' + token));
    return;
  }
  let setup;
  try { setup = JSON.parse(sessionStorage.getItem('bgSetup')); } catch (_) {}
  if (!setup?.participant) { location.replace(location.pathname + location.hash); return; }
  const manifest = JSON.parse(decoder.decode(await openFile(game + '/launch.bin', game + '/launch', key)));
  let page = manifest.page;
  let completed = 0;
  const total = manifest.assets.reduce((sum, asset) => sum + asset.size, 0);
  progress.value = 0;
  progress.hidden = false;
  for (const asset of manifest.assets) {
    const parts = [];
    for (let index = 0; index < asset.files.length; index++) {
      const part = await openFile(game + '/' + asset.files[index], game + '/' + asset.name + '/' + index, key);
      parts.push(part);
      completed += part.byteLength;
      progress.value = completed / total;
    }
    const url = URL.createObjectURL(new Blob(parts, {type: 'application/octet-stream'}));
    page = page.replace('__PRIVATE_' + asset.name + '__', url);
  }
  showPage(page);
}

unlock().catch(error => {
  progress.hidden = true;
  status.textContent = error.name === 'OperationError'
    ? 'This link could not unlock the games. Open the full original link.'
    : 'The game could not load. Check your connection and reload the full private link.';
});
