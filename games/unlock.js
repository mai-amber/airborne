const status = document.querySelector('#status');
const progress = document.querySelector('#progress');
const token = location.hash.slice(1);
const game = new URLSearchParams(location.search).get('play');
const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function openFile(path, label, key) {
  const entry = path.endsWith('launch.bin') || path==='menu.bin';
  const response = await fetch(entry ? path+'?v=study-8' : path, {credentials: 'omit', cache: entry ? 'no-cache':'default', referrerPolicy: 'no-referrer'});
  if (!response.ok) throw new Error('download');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const algorithm = {name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: encoder.encode(label)};
  return crypto.subtle.decrypt(algorithm, key, bytes.subarray(12));
}

// The signed receiver accepts P followed by up to ten digits. Avoid the
// earlier YYMMDDHHmm format so a new code cannot alias a legacy folder.
function newCode() {
  let code;
  do {
    let digits = '';
    while (digits.length < 10) {
      for (const n of crypto.getRandomValues(new Uint8Array(16))) {
        if (n < 250) digits += n % 10;
      }
    }
    code = 'P' + digits.slice(0,10);
  } while (/^P\d\d(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])([01]\d|2[0-3])[0-5]\d$/.test(code));
  return code;
}

// sessionStorage follows the tab across menu, game, F9 and refresh. A new
// tab can inherit a copy, so give every live tab exclusive use of its code.
function claim(code) {
  return new Promise((resolve,reject) => {
    navigator.locks.request('breathing-games:participant:'+code, {ifAvailable:true}, lock => {
      if (!lock) { resolve(null); return; }
      return new Promise(release => resolve(release));
    }).catch(reject);
  });
}

async function participantForTab() {
  const key = 'breathing-games:tab-participant:v1';
  let saved;
  try { saved=JSON.parse(sessionStorage.getItem(key)); } catch (_) {}
  if (!saved || !/^P\d{10}$/.test(saved.code) || !Number.isSafeInteger(saved.launch) || saved.launch<0)
    saved=null;
  for (let attempt=0;attempt<5;attempt++) {
    // Only a menu may assign a new participant. Never silently split a
    // session if a copied link opens another game tab or loses its lock.
    if(game && !saved)throw new Error('use-menu-tab');
    const code=saved?.code || newCode();
    let release=await claim(code);
    // On refresh or F9 the previous document may still be releasing this
    // tab's lock. Give it time before treating the tab as a copy.
    for(let retry=0;saved && !release && retry<3;retry++){
      await new Promise(resolve=>setTimeout(resolve,200));
      release=await claim(code);
    }
    if (!release) { saved=null; continue; }
    const participant=Object.freeze({code,launch:(saved?.launch || 0)+(game?1:0)});
    return {participant,release,save:()=>sessionStorage.setItem(key,JSON.stringify(participant))};
  }
  throw new Error('participant');
}

function showPage(html,tab) {
  // A failed asset fetch must not count as a launch.
  try { tab.save(); }
  catch (_) {
    tab.release();
    progress.hidden=true;
    status.textContent='A participant ID could not be saved. Allow site data in Chrome or Edge and reload this tab.';
    return;
  }
  document.open();
  window.studyParticipant = tab.participant;
  window.addEventListener('pagehide',tab.release,{once:true});
  // A menu returned from the back-forward cache must claim its lock again.
  if (!game) window.addEventListener('pageshow',e=>{ if(e.persisted) location.reload(); });
  document.write(html);
  document.close();
}

async function unlock() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return;
  if (game && !['airborne', 'lantern-courier', 'pirate-ship', 'driftshot'].includes(game)) {
    status.textContent = 'This game link is incomplete. Open the original private link.';
    return;
  }
  const raw = Uint8Array.from(atob(token.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  let tab;
  try { tab = await participantForTab(); }
  catch (error) {
    progress.hidden=true;
    status.textContent = error.message==='use-menu-tab'
      ? 'Open this game in the original menu tab to keep the same player code. For a new player, open the private menu link.'
      : 'A participant ID could not be saved. Allow site data in Chrome or Edge and reload this tab.';
    return;
  }
  status.textContent = game ? 'Opening game…' : 'Opening games…';
  if (!game) {
    const menu = decoder.decode(await openFile('menu.bin', 'menu', key));
    return showPage(menu.replaceAll('__PRIVATE_FRAGMENT__', '#' + token),tab);
  }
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
  return showPage(page,tab);
}

unlock().catch(error => {
  progress.hidden = true;
  status.textContent = error.name === 'OperationError'
    ? 'This link could not unlock the games. Open the full original link.'
    : 'The game could not load. Check your connection and reload the full private link.';
});
