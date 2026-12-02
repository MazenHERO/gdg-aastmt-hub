import { scorePixels, selectPhotos, slots, captions, cropWindow } from './selection.mjs?v=1.0.6';
const $ = id => document.getElementById(id);
const canvas = $('art');
const staging = document.createElement('canvas');
staging.width = canvas.width;
staging.height = canvas.height;
let photos = [];
let chosen = [];
let activePhoto = 0;
let draft;
let savedImage;
let busy = false;
let shared = false;
let ai = false;
let teamCode = '';
try { teamCode = sessionStorage.getItem('gdg-code') || ''; } catch {}
const tell = message => $('status').textContent = message;
function themePreference(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    return localStorage.getItem(key) === 'dark' ? 'dark' : 'light';
  } catch { return 'light'; }
}
function updateThemeIcon(button, theme, surface) {
  if (!button) return;
  const next = theme === 'dark' ? 'light' : 'dark';
  const label = 'Switch ' + surface + ' to ' + next + ' mode';
  button.dataset.mode = theme;
  button.setAttribute('aria-label', label);
  button.title = label;
}
const appTheme = $('app-theme');
function applyAppTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#101827' : '#f6f8fc';
  updateThemeIcon(appTheme, theme, 'studio');
}
applyAppTheme(themePreference('gdg-app-theme'));
appTheme?.addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyAppTheme(theme);
  themePreference('gdg-app-theme', theme);
});

const collageTheme = $('collage-theme');
let exportTheme = themePreference('gdg-collage-theme');
updateThemeIcon(collageTheme, exportTheme, 'collage');
collageTheme?.addEventListener('click', () => {
  const theme = exportTheme === 'dark' ? 'light' : 'dark';
  if (draft && !savedImage) {
    const details = {...draft, collageTheme:theme};
    try {
      paint(details, chosen);
      present(chosen);
      draft = details;
      tell('');
    } catch {
      tell('Could not change the collage theme. Your previous preview is still available.');
      return;
    }
  }
  exportTheme = theme;
  updateThemeIcon(collageTheme, theme, 'collage');
  themePreference('gdg-collage-theme', theme);
});
function generationStatus(message, error = false) {
  const status = $('generate-status');
  if (!status) return tell(message);
  status.textContent = message;
  status.toggleAttribute('data-error', error);
}
const option = (value, label) => new Option(label, value);
const dateLabel = date => new Intl.DateTimeFormat(undefined, {dateStyle:'medium', timeZone:'UTC'}).format(new Date(date + 'T00:00:00Z'));
const auth = () => ({'X-Team-Code':teamCode, 'Content-Type':'application/json'});
const api = path => new URL('./api/' + path, location.href);
const readImage = src => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = reject;
  img.src = src;
});
function scaledImage(img, side) {
  const output = document.createElement('canvas');
  const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
  output.width = Math.max(1, Math.round(img.naturalWidth * scale));
  output.height = Math.max(1, Math.round(img.naturalHeight * scale));
  output.getContext('2d').drawImage(img, 0, 0, output.width, output.height);
  return output;
}
function renderPhotos() {
  $('photos').replaceChildren(...photos.map(photo => {
    const item = document.createElement('div');
    item.className = 'thumb';
    const img = document.createElement('img');
    img.src = photo.thumb;
    img.alt = photo.name;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.ariaLabel = 'Remove ' + photo.name;
    remove.disabled = busy;
    remove.onclick = () => {
      photos = photos.filter(current => current !== photo);
      if (!chosen.some(tile => tile.photo === photo)) URL.revokeObjectURL(photo.url);
      renderPhotos();
      rememberAlbum();
      if (draft && !savedImage) controls();
    };
    item.append(img, remove);
    return item;
  }));
  $('photo-count').textContent = photos.length ? `${photos.length} photos added` : 'Add at least 4 photos for a full collage.';
}
function setBusy(value) {
  busy = value;
  $('files').disabled = value;
  $('generate').disabled = value;
  $('generate').textContent = value ? 'Working…' : 'Generate recap';
  renderPhotos();
}
async function addPhotos(files, restoring = false) {
  if (busy) return;
  setBusy(true);
  let skipped = 0;
  try {
    for (const file of files) {
      if (photos.length >= 60 || file.size > 30 * 1024 * 1024) { skipped++; continue; }
      let url = URL.createObjectURL(file);
      try {
        let img = await readImage(url);
        let source = file;
        if (Math.max(img.naturalWidth, img.naturalHeight) > 1800) {
          const smaller = scaledImage(img, 1800);
          const blob = await new Promise(resolve => smaller.toBlob(resolve, 'image/jpeg', .92));
          if (!blob) throw new Error('Could not resize photo');
          source = new File([blob], file.name, {type:blob.type});
          URL.revokeObjectURL(url);
          url = URL.createObjectURL(source);
          img = await readImage(url);
        }
        const sample = document.createElement('canvas');
        sample.width = sample.height = 24;
        const context = sample.getContext('2d', {willReadFrequently:true});
        context.drawImage(img, 0, 0, 24, 24);
        const score = scorePixels(context.getImageData(0, 0, 24, 24).data, 24, 24);
        photos.push({id:crypto.randomUUID(), name:file.name, img, url, source, thumb:scaledImage(img, 360).toDataURL('image/jpeg', .83), ...score});
      } catch {
        URL.revokeObjectURL(url);
        skipped++;
      }
    }
    generationStatus(skipped ? `Kept ${photos.length} photos. Skipped ${skipped} unreadable files or files above the upload limit (60 photos, 30 MB each).` : '', skipped > 0);
    if (!restoring) rememberAlbum();
  } catch {
    generationStatus('Could not add the remaining photos. The photos already added are still here.', true);
    if (!restoring) rememberAlbum();
  } finally { setBusy(false); }
}
$('files').onchange = event => {
  addPhotos(Array.from(event.target.files));
  event.target.value = '';
};
$('drop').ondragover = event => { event.preventDefault(); $('drop').classList.add('drag'); };
$('drop').ondragleave = () => $('drop').classList.remove('drag');
$('drop').ondrop = event => {
  event.preventDefault();
  $('drop').classList.remove('drag');
  addPhotos(Array.from(event.dataTransfer.files));
};
function paint(details, tiles, image) {
  const ctx = staging.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable');
  ctx.textAlign = 'left';
  const dark = details.collageTheme === 'dark';
  ctx.fillStyle = dark ? '#101827' : '#fff';
  ctx.fillRect(0, 0, 1080, 1350);
  if (image) { ctx.drawImage(image, 0, 0, 1080, 1350); return; }
  slots(tiles.length).forEach(([x,y,w,h], index) => {
    const {photo, cropX, cropY, zoom} = tiles[index];
    const img = photo.img;
    const crop = cropWindow(img.naturalWidth, img.naturalHeight, w, h, zoom, cropX, cropY);
    ctx.save();
    try {
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x,y,w,h,16);
      else ctx.rect(x,y,w,h);
      ctx.clip();
      ctx.drawImage(img, crop.x, crop.y, crop.width, crop.height, x, y, w, h);
    } finally { ctx.restore(); }
  });
  ['#4285f4','#ea4335','#fbbc04','#34a853'].forEach((color,index) => {
    ctx.fillStyle = color;
    ctx.fillRect(36 + 255 * index, 1114, 243, 7);
  });
  ctx.fillStyle = dark ? '#f5f8ff' : '#202124';
  ctx.font = 'bold 52px Arial';
  const words = details.title.split(/\s+/);
  const lines = words.reduce((rows, word) => {
    const last = rows.at(-1);
    if (last && ctx.measureText(last + ' ' + word).width <= 1008) rows[rows.length-1] += ' ' + word;
    else rows.push(word);
    return rows;
  }, []);
  if (lines.length > 2) {
    ctx.font = 'bold 40px Arial';
    ctx.fillText(details.title, 36, 1198, 1008);
  } else lines.forEach((line, index) => ctx.fillText(line, 36, 1186 + index*57, 1008));
  ctx.fillStyle = dark ? '#c5d4eb' : '#3c4043';
  ctx.font = '26px Arial';
  const logo = $('export-logo');
  const hasLogo = logo.complete && logo.naturalWidth > 0;
  if (hasLogo) {
    if (dark) {
      ctx.save();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(69,1294,33,0,Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.drawImage(logo,36,1261,66,66);
  }
  ctx.fillText('GDG  /  SESSION RECAP',hasLogo ? 113 : 36,1306);
  ctx.textAlign = 'right';
  ctx.fillText(dateLabel(details.date),1044,1306);
  ctx.textAlign = 'left';
}

function present(tiles, image) {
  const frame = canvas.closest('.canvas-frame');
  const thumbnail = !image && tiles[0]?.photo.thumb;
  const backdrop = thumbnail ? `url("${thumbnail}")` : 'none';
  if (frame.style.getPropertyValue('--stage-image') !== backdrop) {
    frame.style.setProperty('--stage-image', backdrop);
  }
  canvas.getContext('2d').drawImage(staging, 0, 0);
}

$('export-logo').addEventListener('load', () => {
  if (!draft || savedImage) return;
  try { paint(draft, chosen); present(chosen); } catch {}
});
function selectPhoto(index) {
  if (!chosen[index] || savedImage || index === activePhoto) return;
  activePhoto = index;
  controls();
}

function renderPhotoTargets() {
  const targets = $('photo-targets');
  targets.hidden = Boolean(savedImage);
  targets.replaceChildren();
  if (savedImage) return;
  slots(chosen.length).forEach(([x, y, width, height], index) => {
    const target = document.createElement('button');
    target.type = 'button';
    target.className = 'photo-target';
    target.dataset.photoIndex = index;
    target.setAttribute('aria-label', index ? 'Edit photo ' + (index + 1) : 'Edit featured photo');
    Object.assign(target.style, {
      left: (x / canvas.width * 100) + '%',
      top: (y / canvas.height * 100) + '%',
      width: (width / canvas.width * 100) + '%',
      height: (height / canvas.height * 100) + '%'
    });
    target.addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse' || event.pointerType === 'pen') selectPhoto(index);
    });
    target.addEventListener('focus', () => selectPhoto(index));
    target.addEventListener('click', () => selectPhoto(index));
    targets.append(target);
  });
}

function controls() {
  const tile = chosen[activePhoto];
  if (!tile || savedImage) return;
  $('current-photo').textContent = activePhoto ? 'Editing photo ' + (activePhoto + 1) : 'Editing featured photo';
  for (const target of $('photo-targets').children) {
    target.setAttribute('aria-pressed', String(Number(target.dataset.photoIndex) === activePhoto));
  }
  $('swap').replaceChildren(option('', 'Choose replacement'), ...photos.filter(photo => !chosen.some(slot => slot.photo === photo)).map(photo => option(photo.id,photo.name)));
  $('swap').disabled = $('swap').options.length === 1 || busy;
  $('featured').disabled = activePhoto === 0;
  $('crop-x').value = tile.cropX;
  $('crop-y').value = tile.cropY;
  $('crop-zoom').value = tile.zoom;
  $('crop-zoom-value').value = tile.zoom + '%';
}
function show(result, details, tiles, image) {
  if (!document.getElementById('photo-targets')) throw new Error('Editor files are out of sync');
  paint(details, tiles, image);
  present(tiles, image);
  for (const {photo} of chosen) {
    if (!photos.includes(photo) && !tiles.some(tile => tile.photo === photo)) URL.revokeObjectURL(photo.url);
  }
  draft = details;
  chosen = tiles;
  savedImage = image;
  $('empty').hidden = true;
  canvas.hidden = false;
  document.getElementById("preview-art").hidden = false;
  $('result').hidden = false;
  const editing = !savedImage;
  if (collageTheme) collageTheme.hidden = !editing;
  $('photo-editor').hidden = !editing;
  $('editor-layout').classList.toggle('is-editing', editing);
  document.querySelector('.workspace').classList.toggle('has-editor', editing);
  $('badge').textContent = savedImage ? 'Saved recap' : `${chosen.length}-photo collage`;
  $('social').value = result.social;
  $('whatsapp').value = result.whatsapp;
  activePhoto = 0;
  renderPhotoTargets();
  controls();
}
const makeSlot = photo => ({photo,cropX:50,cropY:50,zoom:100});
function applyEdit(tiles, index = activePhoto) {
  try {
    paint(draft, tiles);
    present(tiles);
    chosen = tiles;
    activePhoto = index;
    tell('');
  } catch {
    tell('That adjustment failed. Your previous crop is still in the preview.');
  }
  controls();
}
function editTile(tile) {
  applyEdit(chosen.map((entry, index) => index === activePhoto ? tile : entry));
}
$('swap').onchange = event => {
  const photo = photos.find(entry => entry.id === event.target.value);
  if (photo) editTile(makeSlot(photo));
};
$('featured').onclick = () => {
  const tiles = [...chosen];
  [tiles[0], tiles[activePhoto]] = [tiles[activePhoto], tiles[0]];
  applyEdit(tiles, 0);
};
for (const [id, key, dimension] of [['crop-x','cropX','width'], ['crop-y','cropY','height']]) {
  $(id).oninput = event => {
    const tile = {...chosen[activePhoto], [key]:Number(event.target.value)};
    const {naturalWidth, naturalHeight} = tile.photo.img;
    const image = {width:naturalWidth, height:naturalHeight};
    const [, , width, height] = slots(chosen.length)[activePhoto];
    const crop = cropWindow(naturalWidth, naturalHeight, width, height, tile.zoom);
    if (tile[key] !== 50 && image[dimension] - crop[dimension] < 1) tile.zoom = 115;
    editTile(tile);
  };
}
$('crop-zoom').oninput = event => editTile({...chosen[activePhoto], zoom:Number(event.target.value)});
$('session').onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const details = Object.fromEntries(['title','date','author','highlight','resource'].map(id => [id,$(id).value.trim()]));
  if (!details.title || !photos.length) {
    generationStatus('Enter a session name and add at least one photo.', true);
    return;
  }
  if (!details.date || Number.isNaN(Date.parse(details.date))) {
    generationStatus('Choose a valid session date.', true);
    return;
  }
  if (details.resource && !/^https?:\/\//i.test(details.resource)) {
    generationStatus('Use an HTTPS or HTTP resources link.', true);
    return;
  }
  generationStatus('Generating your recap...');
  setBusy(true);
  try {
    let selection = selectPhotos(photos,$('count').value);
    let copy = captions(details);
    let note = '';
    if (ai && teamCode && $('use-ai').checked) {
      try {
        const candidates = selectPhotos(photos, Math.min(24, photos.length));
        const response = await fetch(api('generate'), {method:'POST',headers:auth(),body:JSON.stringify({
          details, count:selection.length, photos:candidates.map(photo => ({id:photo.id,image:photo.thumb}))
        })});
        if (!response.ok) throw Error();
        const result = await response.json();
        const picked = result.ids.map(id => candidates.find(photo => photo.id === id));
        if (picked.length !== selection.length || picked.includes(undefined) || new Set(picked).size !== picked.length) throw Error();
        selection = picked;
        copy = {social:result.social, whatsapp:result.whatsapp};
      } catch { note = 'GPT was unavailable. The recap uses the built-in photo selector and captions.'; }
    }
    show(copy, {...details, collageTheme:exportTheme}, selection.map(makeSlot));
    generationStatus('');
    const preview = $('preview-heading');
    const top = preview.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight / 3) preview.scrollIntoView({block:'start'});
    tell(note || (chosen.length < 4 ? 'Add more photos and regenerate for a four- or five-photo collage.' : ''));
  } catch (error) {
    console.error('Could not generate the recap', error);
    generationStatus('Could not generate the recap. Your photos and session details are still here. Try again or remove the last photo you added.', true);
  } finally {
    setBusy(false);
    controls();
  }
};
const filename = () => draft.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-|-$/g,'') || 'gdg-recap';
const sharePNG = $('share-png');
if (!window.GDGAndroid && navigator.share && navigator.canShare) {
  sharePNG.hidden = false;
  sharePNG.onclick = async () => {
    try {
      const encoded = canvas.toDataURL('image/png').split(',')[1];
      const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
      const file = new File([bytes], filename() + '.png', {type:'image/png'});
      if (!navigator.canShare({files:[file]})) {
        tell('Use Download PNG to save this image.');
        return;
      }
      await navigator.share({files:[file]});
    } catch (error) {
      if (error.name !== 'AbortError') tell('Use Download PNG to save this image.');
    }
  };
}

if (location.protocol === 'https:' && !window.GDGAndroid && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
$('download').onclick = () => {
  if (window.GDGAndroid) {
    const encoded = canvas.toDataURL('image/png').split(',')[1];
    window.GDGAndroid.savePng(filename() + '.png', encoded);
    return;
  }
  canvas.toBlob(blob => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename() + '.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }, 'image/png');
};
document.querySelectorAll('[data-copy]').forEach(button => button.onclick = async () => {
  const field = $(button.dataset.copy);
  try {
    if (window.GDGAndroid) window.GDGAndroid.copyText(field.value);
    else await navigator.clipboard.writeText(field.value);
    tell('Copied.');
  }
  catch { field.focus(); field.select(); tell('Text selected. Use your device’s copy command.'); }
});
function openStore(name, store) {
  const connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store, {keyPath:'id'});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  connection.catch(() => {});
  return async (method, value) => {
    const database = await connection;
    return new Promise((resolve, reject) => {
      const tx = database.transaction(store, method === 'put' ? 'readwrite' : 'readonly');
      const request = tx.objectStore(store)[method](...(value === undefined ? [] : [value]));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  };
}
const local = openStore('gdg-recap-studio', 'recaps');
const recovery = openStore('gdg-recap-workspace', 'drafts');
const detailFields = ['title', 'date', 'author', 'highlight', 'resource', 'count'];
function recoveryUnavailable() {
  const status = document.getElementById('recovery-status');
  if (!status) return;
  status.textContent = 'This browser could not save your draft for reopening. Keep this tab open while editing.';
}
function rememberAlbum() {
  recovery('put', {id:'album', files:photos.map(photo => photo.source)}).catch(recoveryUnavailable);
}
$('session').addEventListener('input', event => {
  if (!detailFields.includes(event.target.id)) return;
  const fields = Object.fromEntries(detailFields.map(id => [id,$(id).value]));
  recovery('put', {id:'details', fields}).catch(recoveryUnavailable);
});
async function restoreWorkspace() {
  setBusy(true);
  let timer;
  try {
    const read = Promise.all([recovery('get','details'), recovery('get','album')]);
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Draft recovery timed out')), 2500);
    });
    const [details, album] = await Promise.race([read, deadline]);
    clearTimeout(timer);
    if (details) {
      for (const id of detailFields) {
        if (typeof details.fields[id] === 'string' && (!$(id).value || id === 'count')) $(id).value = details.fields[id];
      }
    }
    if (album?.files.length) {
      setBusy(false);
      await addPhotos(album.files, true);
      if (!document.getElementById('generate-status')?.hasAttribute('data-error')) generationStatus('Recovered the photos and session details from this device.');
    } else generationStatus('');
  } catch {
    recoveryUnavailable();
    generationStatus('');
  } finally {
    clearTimeout(timer);
    setBusy(false);
  }
}
$('save').onclick = async () => {
  const button = $('save');
  button.disabled = true;
  try {
    const record = {...draft,id:crypto.randomUUID(),savedAt:new Date().toISOString(),
      image:canvas.toDataURL('image/jpeg',.91), social:$('social').value, whatsapp:$('whatsapp').value,
      selected:savedImage ? draft.selected : chosen.map(({photo}) => photo.name) };
    if (shared && teamCode) {
      const response = await fetch(api('recaps'),{method:'POST',headers:auth(),body:JSON.stringify(record)});
      if (!response.ok) throw Error();
      tell('Saved to team history.');
    } else { await local('put',record); tell('Saved to history on this device.'); }
  } catch { tell('Could not save this recap. Your preview is still available to download.'); }
  finally { button.disabled = false; }
};
async function loadHistory() {
  const note = $('history-note');
  $('history-items').replaceChildren();
  $('connect').hidden = !shared;
  note.textContent = 'Loading recaps…';
  try {
    let records;
    if (teamCode && shared) {
      const response = await fetch(api('recaps'),{headers:auth()});
      if (response.status === 401) { note.textContent = 'Enter a valid team access code.'; return; }
      if (!response.ok) throw Error();
      records = await response.json();
      note.textContent = 'Showing team recaps.';
    } else {
      records = await local('getAll');
      note.textContent = shared ? 'Showing this device’s recaps. Connect to see the team history.' : 'Showing recaps saved on this device.';
    }
    if (!records.length) note.textContent += ' No recaps saved yet.';
    records.sort((a,b) => b.savedAt.localeCompare(a.savedAt)).forEach(record => {
      const button = document.createElement('button');
      button.className = 'quiet history-entry';
      const img = document.createElement('img');
      img.alt = '';
      if (record.image) img.src = record.image;
      const label = document.createElement('strong');
      label.textContent = record.title;
      const detail = document.createElement('span');
      detail.textContent = [dateLabel(record.date), record.author, record.selected?.join(', ')].filter(Boolean).join(' · ');
      label.append(detail);
      if (record.image) button.append(img); else button.classList.add('text-only');
      button.append(label);
      button.onclick = async () => {
        try {
          let entry = record;
          if (record.key) {
            const response = await fetch(api(record.key), {headers:auth()});
            if (!response.ok) throw Error();
            entry = await response.json();
          }
          const image = await readImage(entry.image);
          show(entry, entry, [], image);
          $('history-dialog').close();
          tell('');
        } catch { note.textContent = 'This saved image could not be opened.'; }
      };
      $('history-items').append(button);
    });
  } catch { note.textContent = 'Recap history could not be loaded.'; }
}
$('history').onclick = () => { $('history-dialog').showModal(); loadHistory(); };
$('connect').onsubmit = event => {
  event.preventDefault();
  teamCode = $('code').value.trim();
  try { sessionStorage.setItem('gdg-code',teamCode); } catch {}
  $('code').value = '';
  $('ai-label').hidden = !(ai && teamCode);
  loadHistory();
};
fetch(api('status')).then(response => response.ok ? response.json() : {}).then(settings => {
  shared = settings.shared === true;
  ai = settings.ai === true;
  $('ai-label').hidden = !(ai && teamCode);
}).catch(() => {});


restoreWorkspace();
