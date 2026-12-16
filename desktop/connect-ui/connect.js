// Bundled local assets only. Never use innerHTML or send CLI output to the website.
const $ = (id) => document.getElementById(id);
const invoke = (action, value = null, reachable = false) =>
  window.__TAURI_INTERNALS__.invoke('connect_command', { action, value, reachable });
const buttons = [...document.querySelectorAll('button[data-action]')];
let configured = false;
let running = false;
let busy = false;

function render() {
  $('mesh').hidden = !configured;
  $('network').hidden = !configured;
  $('status').textContent = busy ? 'Working…' : running ? 'Mesh process running' : configured ? 'Noscat ready · Mesh stopped' : 'Noscat not configured';
  $('status').dataset.running = String(running);
  for (const button of buttons) {
    const action = button.dataset.action;
    button.disabled = busy || (action !== 'configure' && !configured)
      || (running && ['configure', 'create', 'join', 'start'].includes(action))
      || (!running && ['stop', 'invite'].includes(action));
  }
}

function update(result) {
  configured = result.configured;
  running = result.running;
  if (typeof result.output === 'string') $('output').textContent = result.output || 'Done.';
}

async function run(action) {
  if (busy) return;
  const pairing = $('pair').value.trim();
  if (['join', 'invite', 'remove'].includes(action) && !pairing) {
    $('output').textContent = 'Enter the device npub or pairing code first.';
    $('pair').focus();
    return;
  }
  if (action === 'create' && !window.confirm('Create a personal mesh? Noscat uses its default public relays unless separately configured.')) return;
  if (action === 'invite' && !window.confirm('Invite this verified device? Every mesh member can manage membership.')) return;
  if (action === 'remove' && !window.confirm('Remove this device from the mesh?')) return;
  const value = action === 'configure' ? $('exe').value : ['join', 'invite', 'remove'].includes(action) ? pairing : null;
  busy = true;
  render();
  try {
    update(await invoke(action, value, $('reachable').checked));
    if (['start', 'stop'].includes(action)) $('output').textContent = running ? 'Mesh started. Check the device list to confirm connectivity.' : 'Mesh stopped.';
  } catch (error) {
    $('output').textContent = typeof error === 'string' ? error : 'Unable to complete the requested operation.';
  } finally {
    busy = false;
    render();
  }
}

for (const button of buttons) button.addEventListener('click', () => void run(button.dataset.action));
async function poll() {
  if (busy) return;
  try { update(await invoke('status')); render(); } catch { $('status').textContent = 'Local desktop bridge unavailable'; }
}
render();
void poll();
window.setInterval(() => void poll(), 4000);
