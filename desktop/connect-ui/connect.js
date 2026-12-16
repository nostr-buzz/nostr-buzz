// This UI is served exclusively by the bundled local desktop window.
const $ = (id) => document.getElementById(id);
const invoke = (action, value = null, reachable = false) =>
    window.__TAURI_INTERNALS__.invoke('connect_command', { action, value, reachable });
let snapshot = { running: false };
let busy = false;
let polling = false;
let generation = 0;

const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
};

function actionButton(label, action, value, secondary = false) {
    const button = element('button', label, secondary ? 'secondary' : '');
    button.disabled = busy;
    button.addEventListener('click', () => void run(action, value));
    return button;
}

function size(bytes) {
    if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(2) + ' GiB';
    if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toFixed(1) + ' MiB';
    if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KiB';
    return bytes + ' B';
}

function renderDevices() {
    const members = $('members');
    const requests = $('requests');
    members.replaceChildren();
    requests.replaceChildren();
    for (const request of snapshot.requests ?? []) {
        const row = element('article', '', 'device');
        row.append(element('strong', request.name || 'New device'), element('p', request.peer, 'key'));
        row.append(actionButton('Verify and invite', 'invite', request.peer));
        requests.append(row);
    }
    for (const member of snapshot.members ?? []) {
        if (member.self) continue;
        const row = element('article', '', 'device');
        const title = element('div', '', 'section-heading');
        title.append(element('strong', member.name || 'Device'), element('span', member.connected ? 'Connected' : member.online ? 'Online · not connected' : member.state === 'Pending' ? 'Invitation pending' : 'Offline', member.connected ? 'connected' : 'muted'));
        row.append(title, element('p', member.peer, 'key'));
        const actions = element('div', '', 'line');
        actions.append(
            actionButton('Send file', 'send', member.peer),
            actionButton(member.receiving ? 'Stop receiving' : 'Allow receiving', member.receiving ? 'deny' : 'allow', member.peer, true),
            actionButton('Remove', 'remove', member.peer, true),
        );
        row.append(actions);
        if (member.receiving) row.append(element('p', 'This device can send files to you until you stop receiving or stop Buzz Connect.', 'muted'));
        members.append(row);
    }
    if (!(snapshot.members ?? []).some((m) => !m.self) && snapshot.mesh) {
        members.append(element('p', 'No other devices yet. Pair another device to send files.', 'muted'));
    }
}

function renderTransfers() {
    const list = $('transfers');
    list.replaceChildren();
    for (const transfer of snapshot.transfers ?? []) {
        const card = element('article', '', 'device');
        const header = element('div', '', 'section-heading');
        const labels = { queued: 'Queued', transferring: 'Transferring', complete: 'Verified', partial: 'Incomplete · resumable', failed: 'Failed', cancelled: 'Cancelled' };
        header.append(element('strong', transfer.name || 'File'), element('span', labels[transfer.state] || transfer.state, transfer.state === 'complete' ? 'connected' : 'muted'));
        const member = (snapshot.members ?? []).find((m) => m.peer === transfer.peer);
        card.append(header, element('p', (transfer.incoming ? 'From ' : 'To ') + (member?.name || transfer.peer), 'key'));
        const progress = document.createElement('progress');
        progress.max = Math.max(1, transfer.size);
        progress.value = transfer.state === 'complete' ? progress.max : Math.min(progress.max, transfer.bytes);
        progress.setAttribute('aria-label', 'File transfer progress');
        card.append(progress, element('p', size(transfer.bytes) + ' / ' + size(transfer.size), 'muted'));
        if (transfer.error) card.append(element('p', transfer.error, 'error'));
        if (!transfer.incoming && ['queued', 'transferring'].includes(transfer.state)) {
            card.append(actionButton('Cancel', 'cancel', transfer.id, true));
        }
        if (transfer.incoming && transfer.state === 'complete') {
            card.append(actionButton('Open received files', 'inbox', null, true));
        }
        list.append(card);
    }
    if (!(snapshot.transfers ?? []).length) list.append(element('p', 'No transfers in this session.', 'muted'));
}

function render() {
    const running = snapshot.running;
    $('status').textContent = busy ? 'Working…' : running ? 'Buzz Connect running' : snapshot.available === false ? 'Bundled engine missing · update the desktop app' : 'Buzz Connect stopped';
    $('status').dataset.running = String(running);
    $('mesh').hidden = !running;
    $('mesh-title').textContent = snapshot.mesh || 'My devices';
    $('identity').value = snapshot.pairing || '';
    $('copy').disabled = busy || !running;
    $('reachable').disabled = busy || running;
    for (const button of document.querySelectorAll('button[data-action]')) {
        const action = button.dataset.action;
        button.disabled = busy || (action === 'start' && (running || snapshot.available === false))
            || (action === 'stop' && !running) || (['create', 'join'].includes(action) && (!running || !!snapshot.mesh))
            || (action === 'invite' && (!running || !snapshot.mesh));
    }
    renderDevices();
    renderTransfers();
}

async function run(action, value = null) {
    if (busy) return;
    if (['join', 'invite'].includes(action) && !value) value = $('pair').value.trim();
    if (['join', 'invite'].includes(action) && !value) {
        $('output').textContent = 'Enter the pairing code or device key.';
        $('pair').focus();
        return;
    }
    if (action === 'start' && !window.confirm('Start the private mesh using Noscat’s public relays? Your device has an independent identity.')) return;
    if (action === 'invite' && !window.confirm('Verify this device key before inviting it:\n' + value + '\nEvery mesh member can manage membership.')) return;
    if (action === 'allow' && !window.confirm('Allow this device to send files to your received-files folder until you revoke access or stop Buzz Connect?')) return;
    if (action === 'remove' && !window.confirm('Remove this device from the mesh?')) return;
    if (action === 'stop' && !window.confirm('Stop Buzz Connect? Active transfers will be interrupted.')) return;
    busy = true;
    generation += 1;
    $('output').textContent = action === 'join' ? 'Waiting for the other device to invite you (up to 60 seconds)…' : '';
    render();
    try {
        const result = await invoke(action, value, $('reachable').checked);
        if (action !== 'inbox') snapshot = result;
        $('output').textContent = result.output || '';
    } catch (error) {
        $('output').textContent = typeof error === 'string' ? error : 'Unable to complete the requested operation.';
    } finally {
        busy = false;
        render();
    }
}

for (const button of document.querySelectorAll('button[data-action]')) {
    button.addEventListener('click', () => void run(button.dataset.action));
}
$('copy').addEventListener('click', () => {
    $('identity').select();
    try {
        if (!document.execCommand('copy')) throw new Error('copy');
        $('output').textContent = 'Pairing code copied.';
    } catch {
        $('output').textContent = 'Copy the selected pairing code manually.';
    }
});
async function poll() {
    if (busy || polling) return;
    polling = true;
    const current = generation;
    try {
        const result = await invoke('status');
        if (!busy && current === generation && JSON.stringify(result) !== JSON.stringify(snapshot)) {
            snapshot = result;
            render();
        }
    } catch {
        if (!busy && current === generation) $('status').textContent = 'Local engine unavailable.';
    } finally {
        polling = false;
    }
}
render();
void poll();
window.setInterval(() => void poll(), 1500);
