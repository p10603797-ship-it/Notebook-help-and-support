// Backend integration + security tests for the Parley database rules.
//
// Runs against a Supabase project (normally the local one started with
// `npx supabase start`). It creates throw-away test accounts, so do NOT point
// it at your production project.
//
//   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_KEY=<publishable/anon key> npm run test:backend

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const KEY = process.env.SUPABASE_KEY;
if (!KEY) {
  console.error('Set SUPABASE_KEY to your publishable (anon) key.');
  process.exit(1);
}

const run = Math.random().toString(36).slice(2, 8);
const users = {};
const channels = [];

function makeClient() {
  return createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signUp(name) {
  const client = makeClient();
  const username = `${name}_${run}`;
  const { data, error } = await client.auth.signUp({
    email: `${username}@example.test`,
    password: 'correct-horse-42',
    options: { data: { username, display_name: name[0].toUpperCase() + name.slice(1) } },
  });
  assert.ifError(error);
  assert.ok(data.session, 'sign-up should return a session (email confirmation off locally)');
  await client.realtime.setAuth(data.session.access_token);
  return { client, id: data.user.id, username, events: [] };
}

function listen(user) {
  return new Promise((resolve, reject) => {
    const ch = user.client.channel(`user:${user.id}`, { config: { private: true } });
    for (const ev of ['message', 'member', 'read', 'conversation', 'profile', 'membership']) {
      ch.on('broadcast', { event: ev }, (msg) => user.events.push({ event: ev, payload: msg.payload }));
    }
    ch.subscribe((status, err) => {
      if (status === 'SUBSCRIBED') resolve(ch);
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(err ?? new Error(status));
    });
    channels.push(ch);
  });
}

function trySubscribe(client, topic) {
  return new Promise((resolve) => {
    const ch = client.channel(topic, { config: { private: true } });
    channels.push(ch);
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') resolve('SUBSCRIBED');
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') resolve(status);
    });
    setTimeout(() => resolve('TIMEOUT'), 8000);
  });
}

async function waitFor(fn, label, ms = 8000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

let direct; // alice <-> bob
let group;

before(async () => {
  users.alice = await signUp('alice');
  users.bob = await signUp('bob');
  users.carol = await signUp('carol');
  await Promise.all([listen(users.alice), listen(users.bob), listen(users.carol)]);
});

after(async () => {
  for (const ch of channels) await ch.unsubscribe();
  for (const u of Object.values(users)) u.client.realtime.disconnect();
});

test('profiles are created at sign-up with the chosen username', async () => {
  const { data, error } = await users.alice.client.from('profiles').select('*').eq('id', users.alice.id).single();
  assert.ifError(error);
  assert.equal(data.username, users.alice.username);
  assert.equal(data.display_name, 'Alice');
  assert.equal('email' in data, false, 'profiles must not expose email');
});

test('usernames must be unique and valid', async () => {
  const anon = makeClient();
  const taken = await anon.rpc('username_available', { p_username: users.alice.username });
  assert.equal(taken.data, false);
  const free = await anon.rpc('username_available', { p_username: `free_${run}` });
  assert.equal(free.data, true);
  const bad = await anon.rpc('username_available', { p_username: 'No Spaces!' });
  assert.equal(bad.data, false);

  const dup = await anon.auth.signUp({
    email: `dup_${run}@example.test`,
    password: 'correct-horse-42',
    options: { data: { username: users.alice.username, display_name: 'Dup' } },
  });
  assert.ok(dup.error, 'duplicate username must be rejected');
});

test('anonymous visitors cannot read anything', async () => {
  const anon = makeClient();
  const p = await anon.from('profiles').select('*');
  assert.ok(p.error || p.data.length === 0);
  const m = await anon.from('messages').select('*');
  assert.ok(m.error || m.data.length === 0);
  const r = await anon.rpc('search_users', { p_query: 'alice' });
  assert.ok(r.error);
});

test('search finds users by username', async () => {
  const { data, error } = await users.alice.client.rpc('search_users', { p_query: `bob_${run}` });
  assert.ifError(error);
  assert.equal(data[0].id, users.bob.id);
  const self = await users.alice.client.rpc('search_users', { p_query: users.alice.username });
  assert.equal(self.data.some((u) => u.id === users.alice.id), false, 'search excludes yourself');
});

test('one-to-one chat: create, send, receive in realtime, read receipts', async () => {
  const a = await users.alice.client.rpc('get_or_create_direct_conversation', { p_other_user_id: users.bob.id });
  assert.ifError(a.error);
  direct = a.data;
  const again = await users.bob.client.rpc('get_or_create_direct_conversation', { p_other_user_id: users.alice.id });
  assert.equal(again.data, direct, 'same conversation for both people');

  const ins = await users.alice.client
    .from('messages')
    .insert({ conversation_id: direct, body: '  Hello Bob 👋  ' })
    .select()
    .single();
  assert.ifError(ins.error);
  assert.equal(ins.data.body, 'Hello Bob 👋');
  assert.equal(ins.data.sender_id, users.alice.id);

  const ev = await waitFor(
    () => users.bob.events.find((e) => e.event === 'message' && e.payload.message.id === ins.data.id),
    'bob receives message in realtime',
  );
  assert.equal(ev.payload.op, 'INSERT');

  const list = await users.bob.client.rpc('get_my_conversations');
  const conv = list.data.find((c) => c.id === direct);
  assert.ok(conv, 'conversation appears in bob\'s list after first message');
  assert.equal(conv.unread_count, 1);
  assert.equal(conv.other_user.id, users.alice.id);

  const read = await users.bob.client.rpc('mark_conversation_read', { p_conversation_id: direct });
  assert.ifError(read.error);
  await waitFor(
    () => users.alice.events.find((e) => e.event === 'read' && e.payload.user_id === users.bob.id),
    'alice receives read receipt',
  );
  const list2 = await users.bob.client.rpc('get_my_conversations');
  assert.equal(list2.data.find((c) => c.id === direct).unread_count, 0);
});

test('outsiders cannot see or post into a private chat', async () => {
  const c = users.carol.client;
  const conv = await c.from('conversations').select('*').eq('id', direct);
  assert.equal(conv.data.length, 0);
  const msgs = await c.from('messages').select('*').eq('conversation_id', direct);
  assert.equal(msgs.data.length, 0);
  const members = await c.from('conversation_members').select('user_id').eq('conversation_id', direct);
  assert.equal(members.data.length, 0);
  const ins = await c.from('messages').insert({ conversation_id: direct, body: 'sneaky' });
  assert.ok(ins.error, 'insert must be rejected');
  const one = await c.rpc('get_my_conversations', { p_conversation_id: direct });
  assert.equal(one.data.length, 0);

  const spoof = await users.carol.client.from('messages').insert({ conversation_id: direct, body: 'x', sender_id: users.alice.id });
  assert.ok(spoof.error, 'cannot set sender_id');

  assert.notEqual(await trySubscribe(c, `user:${users.alice.id}`), 'SUBSCRIBED', 'cannot listen to another user feed');
  assert.notEqual(await trySubscribe(c, `typing:${direct}`), 'SUBSCRIBED', 'cannot join typing channel of foreign chat');
  assert.equal(await trySubscribe(users.bob.client, `typing:${direct}`), 'SUBSCRIBED', 'members can join typing channel');
});

test('only the sender can edit or delete a message', async () => {
  const ins = await users.alice.client.from('messages').insert({ conversation_id: direct, body: 'tpyo' }).select().single();
  const bobEdit = await users.bob.client.rpc('edit_message', { p_message_id: ins.data.id, p_body: 'hacked' });
  assert.ok(bobEdit.error);
  const bobDel = await users.bob.client.rpc('delete_message', { p_message_id: ins.data.id });
  assert.ok(bobDel.error);
  const directUpdate = await users.alice.client.from('messages').update({ body: 'direct' }).eq('id', ins.data.id).select();
  assert.ok(directUpdate.error || directUpdate.data.length === 0, 'direct UPDATE is not allowed');

  const edit = await users.alice.client.rpc('edit_message', { p_message_id: ins.data.id, p_body: 'typo' });
  assert.ifError(edit.error);
  assert.equal(edit.data.body, 'typo');
  assert.ok(edit.data.edited_at);
  await waitFor(
    () => users.bob.events.find((e) => e.event === 'message' && e.payload.op === 'UPDATE' && e.payload.message.body === 'typo'),
    'bob sees edit',
  );

  const del = await users.alice.client.rpc('delete_message', { p_message_id: ins.data.id });
  assert.ifError(del.error);
  const after = await users.bob.client.from('messages').select('*').eq('id', ins.data.id).single();
  assert.ok(after.data.deleted_at);
  assert.equal(after.data.body, '');
});

test('replies must point at a message in the same chat', async () => {
  const other = await users.carol.client.rpc('get_or_create_direct_conversation', { p_other_user_id: users.bob.id });
  const m = await users.carol.client.from('messages').insert({ conversation_id: other.data, body: 'hi bob' }).select().single();
  const bad = await users.alice.client.from('messages').insert({ conversation_id: direct, body: 'reply', reply_to_id: m.data.id });
  assert.ok(bad.error);
});

test('groups: create, admin rules, history visibility, leave', async () => {
  const g = await users.alice.client.rpc('create_group', { p_name: '  Weekend   plans ', p_member_ids: [users.bob.id] });
  assert.ifError(g.error);
  group = g.data;

  await waitFor(() => users.bob.events.find((e) => e.event === 'member' && e.payload.conversation_id === group), 'bob notified of group');

  const before = await users.bob.client.from('messages').insert({ conversation_id: group, body: 'secret before carol' }).select().single();
  assert.ifError(before.error);

  // Bob is not an admin.
  assert.ok((await users.bob.client.rpc('add_group_members', { p_conversation_id: group, p_user_ids: [users.carol.id] })).error);
  assert.ok((await users.bob.client.rpc('rename_group', { p_conversation_id: group, p_name: 'Mine now' })).error);
  assert.ok((await users.carol.client.from('messages').select('*').eq('conversation_id', group)).data.length === 0);

  const add = await users.alice.client.rpc('add_group_members', { p_conversation_id: group, p_user_ids: [users.carol.id] });
  assert.ifError(add.error);
  assert.equal(add.data, 1);

  const carolMsgs = await users.carol.client.from('messages').select('*').eq('conversation_id', group).order('created_at');
  assert.equal(carolMsgs.data.some((m) => m.body === 'secret before carol'), false, 'new members do not see older history');
  assert.ok(carolMsgs.data.some((m) => m.kind === 'system' && m.meta.action === 'added'));

  const hi = await users.carol.client.from('messages').insert({ conversation_id: group, body: 'hi all' }).select().single();
  assert.ifError(hi.error);
  await waitFor(() => users.alice.events.find((e) => e.event === 'message' && e.payload.message.id === hi.data.id), 'alice gets group msg');
  await waitFor(() => users.bob.events.find((e) => e.event === 'message' && e.payload.message.id === hi.data.id), 'bob gets group msg');

  const rename = await users.alice.client.rpc('rename_group', { p_conversation_id: group, p_name: 'Trip 🏕️' });
  assert.ifError(rename.error);
  await waitFor(() => users.carol.events.find((e) => e.event === 'conversation' && e.payload.name === 'Trip 🏕️'), 'carol sees rename');

  const list = await users.alice.client.rpc('get_my_conversations');
  const conv = list.data.find((c) => c.id === group);
  assert.equal(conv.name, 'Trip 🏕️');
  assert.equal(conv.member_count, 3);
  assert.equal(conv.my_role, 'admin');

  const rm = await users.alice.client.rpc('remove_group_member', { p_conversation_id: group, p_user_id: users.carol.id });
  assert.ifError(rm.error);
  await waitFor(
    () => users.carol.events.find((e) => e.event === 'member' && e.payload.op === 'DELETE' && e.payload.user_id === users.carol.id),
    'carol told she was removed',
  );
  assert.equal((await users.carol.client.from('messages').select('*').eq('conversation_id', group)).data.length, 0);
  assert.ok((await users.carol.client.from('messages').insert({ conversation_id: group, body: 'let me in' })).error);

  const leave = await users.alice.client.rpc('leave_group', { p_conversation_id: group });
  assert.ifError(leave.error);
  const bobList = await users.bob.client.rpc('get_my_conversations', { p_conversation_id: group });
  assert.equal(bobList.data[0].my_role, 'admin', 'bob became admin when the last admin left');
  assert.equal(bobList.data[0].member_count, 1);
});

test('storage: attachments are private to members', async () => {
  const path = `${direct}/${crypto.randomUUID()}/note.txt`;
  const up = await users.alice.client.storage.from('attachments').upload(path, new Blob(['hello'], { type: 'text/plain' }));
  assert.ifError(up.error);
  const bob = await users.bob.client.storage.from('attachments').download(path);
  assert.ifError(bob.error);
  assert.equal(await bob.data.text(), 'hello');
  const carol = await users.carol.client.storage.from('attachments').download(path);
  assert.ok(carol.error, 'outsider cannot download');
  const carolUp = await users.carol.client.storage
    .from('attachments')
    .upload(`${direct}/${crypto.randomUUID()}/x.txt`, new Blob(['x'], { type: 'text/plain' }));
  assert.ok(carolUp.error, 'outsider cannot upload into the chat');

  const avatarOther = await users.carol.client.storage
    .from('avatars')
    .upload(`${users.alice.id}/evil.png`, new Blob(['x'], { type: 'image/png' }));
  assert.ok(avatarOther.error, 'cannot upload into someone else\'s avatar folder');
});

test('profiles: you can only change your own, with validation', async () => {
  const mine = await users.alice.client.from('profiles').update({ display_name: '  Alice   A. ' }).eq('id', users.alice.id).select().single();
  assert.ifError(mine.error);
  assert.equal(mine.data.display_name, 'Alice A.');
  await waitFor(() => users.bob.events.find((e) => e.event === 'profile' && e.payload.display_name === 'Alice A.'), 'bob sees profile change');

  const theirs = await users.alice.client.from('profiles').update({ display_name: 'pwned' }).eq('id', users.bob.id).select();
  assert.equal(theirs.data.length, 0);
  const badName = await users.alice.client.from('profiles').update({ username: 'Bad Name' }).eq('id', users.alice.id);
  assert.ok(badName.error);
  const taken = await users.alice.client.from('profiles').update({ username: users.bob.username }).eq('id', users.alice.id);
  assert.ok(taken.error);
  const avatar = await users.alice.client.from('profiles').update({ avatar_path: `${users.bob.id}/x.jpg` }).eq('id', users.alice.id);
  assert.ok(avatar.error, 'avatar must live in your own folder');
  const lastSeen = await users.alice.client.from('profiles').update({ last_seen_at: '2099-01-01' }).eq('id', users.alice.id);
  assert.ok(lastSeen.error, 'last seen can only be changed by the server');
});

test('delete chat hides it until a new message arrives', async () => {
  const hide = await users.bob.client.rpc('hide_conversation', { p_conversation_id: direct });
  assert.ifError(hide.error);
  let list = await users.bob.client.rpc('get_my_conversations');
  assert.equal(list.data.some((c) => c.id === direct), false);
  assert.equal((await users.bob.client.from('messages').select('*').eq('conversation_id', direct)).data.length, 0, 'history cleared for bob');
  await users.alice.client.from('messages').insert({ conversation_id: direct, body: 'are you there?' });
  list = await users.bob.client.rpc('get_my_conversations');
  const conv = list.data.find((c) => c.id === direct);
  assert.ok(conv, 'conversation returns after a new message');
  assert.equal(conv.unread_count, 1);
  const aliceView = await users.alice.client.from('messages').select('*').eq('conversation_id', direct);
  assert.ok(aliceView.data.length >= 2, 'alice still has her history');
});

test('deleting an account removes the profile', async () => {
  const temp = await signUp('temp');
  const del = await temp.client.rpc('delete_my_account');
  assert.ifError(del.error);
  const p = await users.alice.client.from('profiles').select('id').eq('id', temp.id);
  assert.equal(p.data.length, 0);
});
