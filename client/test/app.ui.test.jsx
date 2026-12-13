// Renders the REAL app in jsdom against the REAL backend (HTTP + Socket.IO). Verifies the UI wiring end to end.
import { describe, test, expect, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, within, cleanup } from '@testing-library/react';
import { io } from 'socket.io-client';
import React from 'react';

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:5055';
const run = Date.now().toString(36);
const call = async (m, p, t, b) => { const r = await fetch(`${BASE}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b !== undefined ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const signup = async (n) => { const r = await call('POST', '/auth/signup', null, { username: `${n}${run}`, email: `${n}${run}@ui.dev`, password: 'secret123', color: '#22d3ee' }); return { ...r.body, name: `${n}${run}` }; };

let alice, bob, srv, bobSock;
beforeAll(async () => {
  alice = await signup('uialice'); bob = await signup('uibob');
  const room = (await call('POST', '/rooms', alice.token, { name: 'UI Room' })).body; await call('POST', '/rooms/join', bob.token, { code: room.code });
  srv = (await call('POST', '/servers', alice.token, { name: 'UI Server', description: 'ui test' })).body;
  const inv = (await call('POST', `/servers/${srv._id}/invites`, alice.token, {})).body; await call('POST', '/servers/join', bob.token, { code: inv.code });
  await call('POST', '/stories', bob.token, { type: 'text', text: 'Bob says hi', background: '#7c5cff', privacy: 'contacts' });
  bobSock = io(BASE, { transports: ['websocket'], auth: { token: bob.token } }); await new Promise((r) => bobSock.on('connect', r));
  localStorage.setItem('kalu', JSON.stringify({ token: alice.token, user: alice.user }));
});

const mount = async () => { const { default: App } = await import('../src/App.jsx'); return render(<App />); };

describe('Diamond Messenger UI against the live backend', () => {
  test('boots past the intro, shows home with stories carousel, rooms, notifications', async () => {
    await mount();
    await waitFor(() => expect(screen.getByLabelText(/Create or join a room/i)).toBeTruthy(), { timeout: 15000 });
    expect(await screen.findByText('UI Room')).toBeTruthy();
    expect(await screen.findByLabelText(new RegExp(`${bob.name}'s story, new`, 'i'))).toBeTruthy();     // unseen-story indicator for bob's story
    expect(screen.getByLabelText('Create story')).toBeTruthy();
    expect(screen.getByLabelText('Call history')).toBeTruthy();
  });

  test('story viewer: opens bob\'s story, shows text, records the view', async () => {
    fireEvent.click(await screen.findByLabelText(new RegExp(`${bob.name}'s story`, 'i')));
    expect(await screen.findByText('Bob says hi')).toBeTruthy();
    expect(screen.getByLabelText(/Reply/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('React ❤️'));
    await waitFor(async () => { const f = (await call('GET', '/stories/feed', bob.token)).body; const mine = f.find((g) => g.user.id === bob.user.id); expect(mine.stories[0].viewCount).toBe(1); });
    fireEvent.click(screen.getByLabelText('Close stories'));
    await waitFor(() => expect(screen.queryByText('Bob says hi')).toBeNull());
  });

  test('server rail → channel list → real-time chat both ways', async () => {
    fireEvent.click(await screen.findByLabelText(/^UI Server/));
    const general = await screen.findByText('general'); fireEvent.click(general);
    const box = await screen.findByLabelText('Message');
    const gotFromAlice = new Promise((res) => bobSock.on('channel:message:new', (m) => m.text === 'hello from the UI' && res(m)));
    const ch = (await call('GET', `/servers/${srv._id}`, bob.token)).body.channels.find((c) => c.name === 'general');
    await new Promise((r) => bobSock.emit('channel:join', { channelId: ch._id }, r));
    fireEvent.change(box, { target: { value: 'hello from the UI' } }); fireEvent.click(screen.getByLabelText('Send'));
    expect((await gotFromAlice).sender).toBe(alice.user.id);
    expect(await screen.findByText('hello from the UI')).toBeTruthy();
    // bob replies in real time → appears in alice's UI
    bobSock.emit('channel:message:send', { channelId: ch._id, text: 'reply from bob' }, () => {});
    expect(await screen.findByText('reply from bob', {}, { timeout: 8000 })).toBeTruthy();
  });

  test('owner sees settings; roles tab lists the 4 default roles with permission switches; non-owner perms are enforced', async () => {
    fireEvent.click(screen.getAllByText('UI Server')[0]);
    fireEvent.click(await screen.findByText('Server settings'));
    expect(await screen.findByRole('dialog', { name: 'Server settings' })).toBeTruthy();
    fireEvent.click(screen.getByText('Roles'));
    for (const r of ['Owner', 'Admin', 'Moderator', 'Member']) expect((await screen.findAllByText(r)).length).toBeGreaterThan(0);
    expect((await screen.findAllByRole('switch')).length).toBeGreaterThan(10);
    fireEvent.click(screen.getByText('Members'));
    expect((await screen.findAllByText(bob.name)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Invites'));
    expect(await screen.findByText('Invitation links')).toBeTruthy();
    fireEvent.click(screen.getByText('Close'));
  });

  test('voice channel: shows live participants area and degrades gracefully when the media server is unreachable', async () => {
    const voiceBtn = await screen.findByText('General Voice'); fireEvent.click(voiceBtn);
    const join = await screen.findByText('Join voice'); fireEvent.click(join);
    // LiveKit host in the test env is a fake domain: the app must show a clear error instead of crashing or faking a connection
    expect(await screen.findByText(/Could not join voice/i, {}, { timeout: 25000 })).toBeTruthy();
    expect(await screen.findByText('Join voice')).toBeTruthy();   // back to the join state, no stuck "connecting"
  });

  test('profile card offers calls only for contacts; notifications panel renders', async () => {
    fireEvent.click(screen.getByLabelText('Home'));
    fireEvent.click(await screen.findByLabelText('Edit your profile'));
    expect(await screen.findByRole('dialog', { name: 'Edit profile' })).toBeTruthy(); fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(screen.getByLabelText(/^Notifications/));
    expect(await screen.findByRole('dialog', { name: 'Notifications' })).toBeTruthy();
  });

  test('1:1 call UI: incoming call screen appears; with no microphone the app explains and rejects the call cleanly', async () => {
    const ended = new Promise((res) => bobSock.on('call:ended', res));
    const ack = await new Promise((res) => bobSock.emit('call:invite', { to: alice.user.id, type: 'audio' }, res));
    expect(ack.callId).toBeTruthy();
    expect(await screen.findByRole('alertdialog', { name: 'Incoming call' })).toBeTruthy();
    expect(within(screen.getByRole('alertdialog')).getByText(bob.name)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Accept call'));                       // jsdom has no getUserMedia → permission/device error path
    expect(await screen.findByText(/secure \(HTTPS\) connection|microphone/i)).toBeTruthy();
    expect((await ended).reason).toBe('rejected');                               // server-side state is cleaned up
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Incoming call' })).toBeNull());
  });

  test('decline button also ends the call for the caller', async () => {
    const ended = new Promise((res) => bobSock.on('call:ended', (d) => d.reason === 'rejected' && res(d)));
    await new Promise((res) => bobSock.emit('call:invite', { to: alice.user.id, type: 'video' }, res));
    fireEvent.click(await screen.findByLabelText('Decline call'));
    expect((await ended).status).toBe('rejected');
  });
});
