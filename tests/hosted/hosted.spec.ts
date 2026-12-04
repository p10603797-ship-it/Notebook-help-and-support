import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';

/**
 * The same flows as tests/e2e, for the build that runs inside Claude. Each person is a separate
 * browser session signed in to (a stand-in for) Claude, so there are no passwords: people pick a
 * display name and username on their first visit.
 */

const SHOTS = 'test-results/hosted-screenshots';
mkdirSync(SHOTS, { recursive: true });
const MOCK = readFileSync(new URL('./mock-claude.js', import.meta.url), 'utf8');
const RUN = Date.now().toString(36).slice(-5);

interface Person {
  uid: string;
  name: string;
  first: string;
  username: string;
}
const person = (first: string, last: string): Person => ({
  uid: `user_${first.toLowerCase()}_${RUN}`,
  name: `${first} ${last}`,
  first,
  username: `${first.toLowerCase()}_${last.toLowerCase()}`,
});
const alice = person('Alice', 'Rivera');
const bob = person('Bob', 'Okafor');
const cara = person('Cara', 'Lindqvist');
const GROUP = 'Weekend plans';
const DESKTOP = { width: 1360, height: 860 };

type Session = { ctx: BrowserContext; page: Page };

async function open(
  browser: Browser,
  who: Person,
  opts: { viewport?: { width: number; height: number }; canWrite?: boolean; theme?: 'dark' | 'light'; touch?: boolean; phone?: boolean } = {},
): Promise<Session> {
  const ctx = await browser.newContext({
    viewport: opts.viewport ?? DESKTOP,
    deviceScaleFactor: 2,
    hasTouch: opts.touch,
    isMobile: opts.phone,
  });
  // Parley doesn't ask Claude for names, so the stand-in has none to give.
  const cfg = { uid: who.uid, name: '', canWrite: opts.canWrite ?? true, isOwner: who === alice };
  // Claude marks <html> with the viewer's theme before the page's scripts run.
  const theme = opts.theme
    ? `document.addEventListener('readystatechange', () => { if (document.readyState === 'interactive') document.documentElement.dataset.theme = '${opts.theme}'; });`
    : '';
  await ctx.addInitScript(`window.__MOCK__ = ${JSON.stringify(cfg)};${theme}${MOCK}`);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror ${who.first}] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && console.log(`[console ${who.first}] ${m.text()}`));
  await page.goto('/');
  return { ctx, page };
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.jpg`, quality: 88 });
}

async function onboard(page: Page, u: Person, screenshot?: string) {
  await expect(page.getByRole('heading', { name: 'Welcome to Parley' })).toBeVisible();
  await page.getByLabel('Display name').fill(u.name);
  // A username is suggested from the name.
  await expect(page.getByLabel('Username')).toHaveValue(u.username);
  await expect(page.getByText('✓ Available')).toBeVisible();
  if (screenshot) await shot(page, screenshot);
  await page.getByRole('button', { name: 'Start chatting' }).click();
  await expectReady(page, u);
}

async function expectReady(page: Page, u: Person) {
  await expect(page.getByRole('heading', { name: 'Chats' })).toBeVisible();
  await expect(page.locator('.me-btn')).toContainText(u.name);
}

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' });
const log = (page: Page) => page.getByRole('log', { name: 'Messages' });
const bubble = (page: Page, text: string) => page.locator('.msg-row', { hasText: text }).last();
const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const convRow = (page: Page, name: string) =>
  page
    .locator('nav[aria-label="Conversations"] .conv')
    .filter({ has: page.locator('.conv-name', { hasText: new RegExp(`^${escapeRe(name)}$`) }) });

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await composer(page).press('Enter');
  await expect(bubble(page, text)).toBeVisible();
}

async function openChat(page: Page, name: string) {
  await convRow(page, name).click();
  await expect(page.locator('.chat-title')).toHaveText(name);
}

async function messageAction(page: Page, text: string, action: string) {
  const row = bubble(page, text);
  await row.hover();
  await row.getByRole('button', { name: 'Message options' }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

async function dump(page: Page) {
  const res = await page.request.get('/__dump');
  return (await res.json()) as { writes: number; docs: Record<string, Record<string, unknown>> };
}

async function api(page: Page, as: string, body: Record<string, unknown>) {
  const res = await page.request.post('/api', { data: JSON.stringify({ as, ...body }) });
  return (await res.json()) as { ok: boolean; exists?: boolean; error?: { code: string } };
}

test.describe.serial('Parley inside Claude', () => {
  let A: Session;
  let B: Session;
  let C: Session;

  test.beforeAll(async ({ browser, request }) => {
    await request.get('/__reset');
    A = await open(browser, alice);
    B = await open(browser, bob);
    C = await open(browser, cara);
  });

  test.afterAll(async () => {
    await Promise.all([A?.ctx.close(), B?.ctx.close(), C?.ctx.close()]);
  });

  test('1. first visit: pick a name (no password needed)', async () => {
    await onboard(A.page, alice, 'h00-welcome');
    await onboard(B.page, bob);

    // Usernames are unique: Cara can't take Bob's.
    await expect(C.page.getByRole('heading', { name: 'Welcome to Parley' })).toBeVisible();
    await C.page.getByLabel('Display name').fill(cara.name);
    await C.page.getByLabel('Username').fill(bob.username);
    await expect(C.page.getByText('That username is already taken.')).toBeVisible();
    await C.page.getByLabel('Username').fill(cara.username);
    await expect(C.page.getByText('✓ Available')).toBeVisible();
    await C.page.getByRole('button', { name: 'Start chatting' }).click();
    await expectReady(C.page, cara);

    await expect(A.page.getByText('No conversations yet')).toBeVisible();
    await shot(A.page, 'h01-ready');
  });

  test('2. the same Claude account on another device signs straight in', async ({ browser, request }) => {
    const other = await open(browser, bob, { viewport: { width: 820, height: 1180 }, touch: true });
    await expectReady(other.page, bob);
    await other.ctx.close();

    // Someone who opens a public link (view access only) is told how to get in, and can't see
    // anyone's profile or chats.
    const dana = person('Dana', 'Viewer');
    await request.get(`/__readonly?uid=${dana.uid}`);
    const viewer = await open(browser, dana, { canWrite: false });
    await expect(viewer.page.getByRole('heading', { name: "You can't send messages yet" })).toBeVisible();
    await shot(viewer.page, 'h02-view-only');
    const prof = await api(viewer.page, dana.uid, { op: 'get', path: `profiles/${bob.uid}` });
    expect(prof.ok && prof.exists).toBe(false);
    const list = (await api(viewer.page, dana.uid, { op: 'query', collection: 'profiles' })) as unknown as { docs: unknown[] };
    expect(list.docs).toHaveLength(0);
    await expect(viewer.page.locator('.person, .conv')).toHaveCount(0);
    await viewer.ctx.close();
  });

  test('3. search for another user by username', async () => {
    const { page } = A;
    await page.getByRole('button', { name: 'New chat', exact: true }).first().click();
    await page.getByRole('searchbox', { name: 'Search people by username' }).fill('bob');
    const result = page.locator('.person', { hasText: bob.name });
    await expect(result).toBeVisible();
    await expect(result).toContainText(`@${bob.username}`);
    await shot(page, 'h03-search');
  });

  test('4. start a private chat', async () => {
    const { page } = A;
    await page.locator('.person', { hasText: bob.name }).click();
    await expect(page.locator('.chat-title')).toHaveText(bob.name);
    await expect(page.getByText(`Say hello to ${bob.first}`)).toBeVisible();
  });

  test('5. send messages between two accounts in real time', async () => {
    await send(A.page, 'Hi Bob! 👋 Are you around?');
    await expect(convRow(B.page, alice.name)).toBeVisible();
    await expect(convRow(B.page, alice.name)).toHaveAttribute('aria-label', /1 unread/);
    await expect(convRow(B.page, alice.name)).toContainText('Hi Bob!');
    await openChat(B.page, alice.name);
    await expect(bubble(B.page, 'Are you around?')).toBeVisible();

    // Read receipt
    await expect(bubble(A.page, 'Are you around?').getByLabel('Read')).toBeVisible();

    // Online + typing
    await expect(A.page.locator('.chat-status')).toHaveText('online');
    await composer(B.page).pressSequentially('Hey Alice, all good', { delay: 40 });
    await expect(A.page.locator('.chat-status')).toHaveText('typing…');
    await composer(B.page).press('Enter');
    await expect(bubble(A.page, 'Hey Alice, all good')).toBeVisible();
    await expect(A.page.locator('.chat-status')).not.toHaveText('typing…');

    // Reply
    const bobsMsg = bubble(A.page, 'Hey Alice, all good');
    await bobsMsg.hover();
    await bobsMsg.getByRole('button', { name: 'Reply' }).click();
    await expect(A.page.locator('.composer-context')).toContainText(`Replying to ${bob.name}`);
    await send(A.page, 'Great to hear!');
    await expect(bubble(B.page, 'Great to hear!').locator('.quote')).toContainText('Hey Alice, all good');

    // Edit
    await messageAction(A.page, 'Are you around?', 'Edit');
    await expect(A.page.locator('.composer-context')).toContainText('Editing message');
    await composer(A.page).fill('Hi Bob! 👋 Are you free on Saturday?');
    await composer(A.page).press('Enter');
    await expect(bubble(B.page, 'Are you free on Saturday?')).toContainText('edited');

    // Delete for everyone
    await send(A.page, 'oops, wrong chat');
    await expect(bubble(B.page, 'oops, wrong chat')).toBeVisible();
    await messageAction(A.page, 'oops, wrong chat', 'Delete for everyone');
    await A.page.getByRole('dialog').getByRole('button', { name: 'Delete for everyone' }).click();
    await expect(log(A.page).getByText('You deleted this message')).toBeVisible();
    await expect(log(B.page).getByText('This message was deleted')).toBeVisible();
    await expect(log(B.page).getByText('oops, wrong chat')).toHaveCount(0);
    await expect(convRow(B.page, alice.name)).toContainText('This message was deleted');

    // Search in the conversation
    await B.page.getByRole('button', { name: 'Search in conversation' }).click();
    await B.page.getByRole('searchbox', { name: 'Search messages' }).fill('saturday');
    await expect(B.page.locator('.search-result')).toHaveCount(1);
    await B.page.locator('.search-result').click();
    await expect(bubble(B.page, 'Are you free on Saturday?').locator('mark.search-hit')).toHaveText('Saturday');
    await B.page.getByRole('button', { name: 'Close search' }).click();

    await shot(A.page, 'h05-private-chat-alice');
    await shot(B.page, 'h05-private-chat-bob');
  });

  test('5b. messages are stored encrypted; private data stays private', async () => {
    const { docs } = await dump(A.page);
    const all = JSON.stringify(docs);
    for (const secret of ['Are you free on Saturday', 'Hey Alice', 'Great to hear', 'oops, wrong chat']) {
      expect(all).not.toContain(secret);
    }
    // Chats only list their members.
    const convs = Object.entries(docs).filter(([p]) => /^convs\/[^/]+$/.test(p));
    expect(convs).toHaveLength(1);
    expect((convs[0][1].members as string[]).sort()).toEqual([alice.uid, bob.uid].sort());

    // Cara can't read Alice's private key or change Alice's profile.
    const keys = await api(C.page, cara.uid, { op: 'get', path: `data/users/${alice.uid}/keys` });
    expect(keys.exists).toBe(false);
    const write = await api(C.page, cara.uid, { op: 'update', path: `profiles/${alice.uid}`, data: { name: 'hacked' } });
    expect(write.ok).toBe(false);
    // Cara has no way into the chat in the app either.
    await expect(convRow(C.page, alice.name)).toHaveCount(0);
  });

  test('6. create a group', async () => {
    const { page } = A;
    await page.locator('.sidebar').getByRole('button', { name: 'More options' }).click();
    await page.getByRole('menuitem', { name: 'New group' }).click();
    await page.getByRole('searchbox', { name: 'Search people by username' }).fill(bob.username);
    await page.locator('.person', { hasText: bob.name }).click();
    await page.getByRole('button', { name: /Next · 1 selected/ }).click();
    await page.getByLabel('Group name').fill(GROUP);
    await page.getByRole('button', { name: 'Create group' }).click();
    await expect(page.locator('.chat-title')).toHaveText(GROUP);
    await expect(page.locator('.system-msg', { hasText: `You created the group “${GROUP}”` })).toBeVisible();
    await expect(convRow(B.page, GROUP)).toBeVisible();
    await send(A.page, 'Secret planning before Cara joins');
  });

  test('7. add people to the group', async () => {
    const { page } = A;
    await page.locator('.chat-who').click();
    await expect(page.getByRole('complementary', { name: 'Group info' })).toBeVisible();
    await page.getByRole('button', { name: 'Add members' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add members' });
    await dialog.getByRole('searchbox', { name: 'Search people by username' }).fill(cara.username);
    await dialog.locator('.person', { hasText: cara.name }).click();
    await dialog.getByRole('button', { name: 'Add 1' }).click();
    await expect(page.locator('.system-msg', { hasText: `You added ${cara.name}` })).toBeVisible();
    await expect(page.locator('.info-panel')).toContainText('3 members');
    await shot(page, 'h07-group-info');
    await page.locator('.info-panel').getByRole('button', { name: 'Close' }).click();
    await expect(convRow(C.page, GROUP)).toBeVisible();
  });

  test('8. send group messages', async () => {
    await send(A.page, "Who's in for a picnic on Saturday?");
    await openChat(B.page, GROUP);
    await openChat(C.page, GROUP);
    const inB = bubble(B.page, 'picnic on Saturday');
    await expect(inB).toBeVisible();
    await expect(inB.locator('.msg-sender')).toHaveText(alice.name);
    await expect(bubble(C.page, 'picnic on Saturday')).toBeVisible();

    // Messages from before Cara joined stay private to the earlier members.
    await expect(bubble(B.page, 'Secret planning')).toBeVisible();
    await expect(log(C.page).getByText('Secret planning')).toHaveCount(0);

    await send(C.page, 'Count me in! 🧺');
    await send(B.page, "I'll bring lemonade 🍋");
    await expect(bubble(A.page, 'Count me in!').locator('.msg-sender')).toHaveText(cara.name);
    await expect(bubble(A.page, 'bring lemonade').locator('.msg-sender')).toHaveText(bob.name);
    await expect(bubble(B.page, 'Count me in!').locator('.msg-sender')).toHaveText(cara.name);
    await expect(bubble(C.page, 'bring lemonade').locator('.msg-sender')).toHaveText(bob.name);
    await shot(A.page, 'h08-group-chat');
  });

  test('8b. admins manage members, members can leave', async () => {
    const { page } = A;
    await page.locator('.chat-who').click();
    const panel = page.locator('.info-panel');
    await panel.getByRole('button', { name: `Options for ${bob.name}` }).click();
    await page.getByRole('menuitem', { name: 'Make admin' }).click();
    await expect(page.locator('.system-msg', { hasText: `You made ${bob.name} an admin` })).toBeVisible();
    await panel.getByRole('button', { name: 'Close' }).click();

    await B.page.locator('.chat-who').click();
    await B.page.getByRole('button', { name: 'Rename group' }).click();
    await B.page.getByLabel('Group name').fill(`${GROUP}!`);
    await B.page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.chat-title')).toHaveText(`${GROUP}!`);
    await B.page.locator('.info-panel').getByRole('button', { name: 'Close' }).click();

    await C.page.getByRole('button', { name: 'More options' }).last().click();
    await C.page.getByRole('menuitem', { name: 'Leave group' }).click();
    await C.page.getByRole('dialog').getByRole('button', { name: 'Leave group' }).click();
    await expect(convRow(C.page, `${GROUP}!`)).toHaveCount(0);
    await expect(page.locator('.system-msg', { hasText: `${cara.name} left the group` })).toBeVisible();

    // After leaving, Cara can't read what's said next.
    await send(A.page, 'Cara has gone, cake is a surprise');
    await expect(bubble(B.page, 'cake is a surprise')).toBeVisible();
    expect(JSON.stringify((await dump(A.page)).docs)).not.toContain('cake is a surprise');
  });

  test('8c. profile pictures, photos, files and emoji', async () => {
    const IMAGE = 'public/icon-512.png';

    await B.page.locator('.me-btn').click();
    const settings = B.page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByText('Signed in with your Claude account')).toBeVisible();
    await settings.locator('input[type=file]').setInputFiles(IMAGE);
    await expect(B.page.getByText('Profile picture updated')).toBeVisible();
    await settings.getByLabel('About').fill('Weekend picnic organiser');
    await settings.getByRole('button', { name: 'Save changes' }).click();
    await expect(B.page.getByText('Profile saved')).toBeVisible();
    await shot(B.page, 'h08c-settings');
    await settings.getByRole('button', { name: 'Back' }).click();
    await expect(convRow(A.page, bob.name).locator('img')).toBeVisible();

    await openChat(A.page, bob.name);
    await A.page.locator('.chat-who').click();
    await expect(A.page.locator('.info-panel')).toContainText('Weekend picnic organiser');
    await A.page.locator('.info-panel').getByRole('button', { name: 'Close' }).click();

    // A photo with a caption
    await A.page.locator('.composer input[type=file]').setInputFiles(IMAGE);
    await expect(A.page.locator('.composer-file')).toContainText('icon-512.png');
    await composer(A.page).fill('Our new logo');
    await composer(A.page).press('Enter');
    await expect(bubble(A.page, 'Our new logo').getByLabel('Sent')).toBeVisible();
    await openChat(B.page, alice.name);
    const photo = bubble(B.page, 'Our new logo').locator('.att-image img');
    await expect(photo).toBeVisible();
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await photo.click();
    await expect(B.page.locator('.lightbox img')).toBeVisible();
    await B.page.keyboard.press('Escape');
    await expect(B.page.locator('.lightbox')).toHaveCount(0);

    // A document, saved through Claude's download prompt
    await A.page.locator('.composer input[type=file]').setInputFiles({
      name: 'picnic-list.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Blanket\nLemonade\nSandwiches\n'),
    });
    await composer(A.page).press('Enter');
    const card = B.page.getByRole('button', { name: 'Download picnic-list.txt' });
    await expect(card).toBeEnabled();
    await card.click();
    await expect.poll(() => B.page.evaluate(() => (window as unknown as { __saved: { filename: string }[] }).__saved.map((s) => s.filename))).toContain(
      'picnic-list.txt',
    );

    // Emoji picker
    await A.page.getByRole('button', { name: 'Emoji', exact: true }).click();
    await A.page.getByRole('searchbox', { name: 'Search emoji' }).fill('party');
    await A.page.locator('.emoji-grid button', { hasText: '🎉' }).first().click();
    await expect(composer(A.page)).toHaveValue('🎉');
    await composer(A.page).press('Enter');
    await expect(B.page.locator('.bubble.jumbo', { hasText: '🎉' })).toBeVisible();
    await shot(B.page, 'h08c-photo-and-emoji');

    // Group picture
    await openChat(A.page, `${GROUP}!`);
    await A.page.locator('.chat-who').click();
    await A.page.locator('.info-panel input[type=file]').setInputFiles(IMAGE);
    await expect(A.page.getByText('Group picture updated')).toBeVisible();
    await expect(A.page.locator('.system-msg', { hasText: 'You changed the group picture' })).toBeVisible();
    await A.page.locator('.info-panel').getByRole('button', { name: 'Close' }).click();
    await expect(convRow(B.page, `${GROUP}!`).locator('img')).toBeVisible();
  });

  test('9. data is still there after a refresh', async () => {
    const { page } = A;
    await page.reload();
    await expectReady(page, alice);
    await expect(convRow(page, `${GROUP}!`)).toBeVisible();
    await openChat(page, `${GROUP}!`);
    await expect(bubble(page, 'Count me in!')).toBeVisible();
    await expect(bubble(page, 'Secret planning')).toBeVisible();
    await openChat(page, bob.name);
    await expect(bubble(page, 'Are you free on Saturday?')).toBeVisible();
    await expect(bubble(page, 'Great to hear!')).toBeVisible();
    await expect(bubble(page, 'Our new logo').locator('.att-image img')).toBeVisible();
  });

  test('10. close Parley and come back later', async ({ browser }) => {
    await A.ctx.close();
    A = await open(browser, alice);
    await expectReady(A.page, alice);
    await expect(convRow(A.page, bob.name)).toBeVisible();
    await expect(convRow(A.page, `${GROUP}!`)).toBeVisible();
    await openChat(A.page, bob.name);
    await expect(bubble(A.page, 'Great to hear!')).toBeVisible();
  });

  test('11. responsive layout on desktop, iPad and phone', async ({ browser }) => {
    const sizes = [
      { name: 'desktop', viewport: { width: 1440, height: 900 }, touch: false },
      { name: 'ipad-portrait', viewport: { width: 820, height: 1180 }, touch: true },
      { name: 'ipad-landscape', viewport: { width: 1180, height: 820 }, touch: true },
      { name: 'ipad-mini', viewport: { width: 744, height: 1133 }, touch: true },
      { name: 'phone', viewport: { width: 390, height: 844 }, touch: true },
    ];
    for (const s of sizes) {
      const { ctx, page } = await open(browser, alice, { viewport: s.viewport, touch: s.touch, phone: s.name === 'phone' });
      await expectReady(page, alice);
      await expect(convRow(page, bob.name)).toBeVisible();
      await shot(page, `h11-${s.name}-list`);

      await convRow(page, bob.name).click();
      await expect(bubble(page, 'Great to hear!')).toBeVisible();
      const sidebar = page.locator('.sidebar');
      // Below 768px wide (phones, iPad mini upright, Claude's side panel) one pane shows at a time.
      const onePane = s.viewport.width < 768;
      if (onePane) {
        await expect(sidebar).toBeHidden();
        await expect(page.getByRole('button', { name: 'Back to chats' })).toBeVisible();
      } else {
        await expect(sidebar).toBeVisible();
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await expect(composer(page)).toBeVisible();
      await shot(page, `h11-${s.name}-chat`);

      if (s.touch) {
        // Touch: long-press opens the message actions.
        const target = page.locator('.msg-row.in', { hasText: 'Hey Alice, all good' }).locator('.bubble');
        await target.dispatchEvent('contextmenu');
        await expect(page.getByRole('menu', { name: 'Message actions' })).toBeVisible();
        if (s.name === 'phone') await shot(page, 'h11-phone-actions');
        await page.getByRole('menuitem', { name: 'Reply' }).click();
        await expect(page.locator('.composer-context')).toBeVisible();
      }
      if (onePane) {
        await page.getByRole('button', { name: 'Back to chats' }).click();
        await expect(sidebar).toBeVisible();
        await expect(page.locator('.chat')).toBeHidden();
      }
      await ctx.close();
    }
  });

  test("dark mode follows Claude's theme", async ({ browser }) => {
    const { ctx, page } = await open(browser, alice, { theme: 'dark', viewport: { width: 1180, height: 820 }, touch: true });
    await convRow(page, `${GROUP}!`).click();
    await expect(bubble(page, 'Count me in!')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await shot(page, 'h12-dark-ipad');
    // Switching Claude to light mode while Parley is open follows along.
    const bg = () => page.evaluate(() => getComputedStyle(document.querySelector('.sidebar')!).backgroundColor);
    const darkBg = await bg();
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect.poll(bg).not.toBe(darkBg);
    await ctx.close();
  });

  test('admin removes a member; last seen shows when someone goes offline', async () => {
    const { page } = A;
    await openChat(page, `${GROUP}!`);
    await page.locator('.chat-who').click();
    await page.locator('.info-panel').getByRole('button', { name: `Options for ${bob.name}` }).click();
    await page.getByRole('menuitem', { name: 'Remove from group' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page.locator('.system-msg', { hasText: `You removed ${bob.name}` })).toBeVisible();
    await expect(convRow(B.page, `${GROUP}!`)).toHaveCount(0);
    await expect(B.page.getByText(`You're no longer a member of “${GROUP}!”`)).toBeVisible();
    await page.locator('.info-panel').getByRole('button', { name: 'Close' }).click();

    await openChat(page, bob.name);
    await expect(page.locator('.chat-status')).toHaveText('online');
    await B.ctx.close();
    await expect(page.locator('.chat-status')).toHaveText(/last seen/, { timeout: 30_000 });
  });
});
