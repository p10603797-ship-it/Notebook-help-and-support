import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/**
 * Walks through every major flow with three real accounts talking to each other
 * in separate browser sessions:
 *  1. create account  2. log in  3. search users  4. private chat  5. two-way messaging
 *  6. create group  7. add members  8. group messages  9. refresh  10. log out / in
 *  11. responsive layout (desktop, iPad, phone)
 */

const RUN = Date.now().toString(36).slice(-6);
const PASSWORD = 'Parley-test-pass-42';
const SHOTS = 'test-results/screenshots';
mkdirSync(SHOTS, { recursive: true });

interface User {
  name: string;
  first: string;
  username: string;
  email: string;
}
const user = (first: string, last: string): User => ({
  name: `${first} ${last}`,
  first,
  username: `${first.toLowerCase()}_${RUN}`,
  email: `${first.toLowerCase()}_${RUN}@example.com`,
});
const alice = user('Alice', 'Rivera');
const bob = user('Bob', 'Okafor');
const cara = user('Cara', 'Lindqvist');
const GROUP = 'Weekend plans';

const DESKTOP = { width: 1360, height: 860 };

async function newSession(browser: Browser) {
  const ctx = await browser.newContext({ viewport: DESKTOP, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  return { ctx, page };
}

/** Save a screenshot (JPEG keeps the files small enough to keep in the docs). */
async function shot(page: Page, name: string) {
  await page.waitForTimeout(400); // let entrance animations finish
  await page.screenshot({ path: `${SHOTS}/${name}.jpg`, quality: 88 });
}

async function signUp(page: Page, u: User, screenshot?: string) {
  await page.goto('/signup');
  await page.getByLabel('Display name').fill(u.name);
  await page.getByLabel('Username').fill(u.username);
  await page.getByLabel('Email').fill(u.email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await expect(page.getByText('Username available')).toBeVisible();
  if (screenshot) await shot(page, screenshot);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expectSignedIn(page, u);
}

async function logIn(page: Page, u: User) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(u.email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expectSignedIn(page, u);
}

async function expectSignedIn(page: Page, u: User) {
  await expect(page.getByRole('heading', { name: 'Chats' })).toBeVisible();
  await expect(page.locator('.me-btn')).toContainText(u.name);
}

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' });

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await composer(page).press('Enter');
  await expect(bubble(page, text)).toBeVisible();
}

const log = (page: Page) => page.getByRole('log', { name: 'Messages' });
const bubble = (page: Page, text: string) => page.locator('.msg-row', { hasText: text }).last();
const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const convRow = (page: Page, name: string) =>
  page
    .locator('nav[aria-label="Conversations"] .conv')
    .filter({ has: page.locator('.conv-name', { hasText: new RegExp(`^${escapeRe(name)}$`) }) });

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

test.describe.serial('Parley main flows', () => {
  let A: { ctx: BrowserContext; page: Page };
  let B: { ctx: BrowserContext; page: Page };
  let C: { ctx: BrowserContext; page: Page };

  test.beforeAll(async ({ browser }) => {
    A = await newSession(browser);
    B = await newSession(browser);
    C = await newSession(browser);
  });

  test.afterAll(async () => {
    await Promise.all([A?.ctx.close(), B?.ctx.close(), C?.ctx.close()]);
  });

  test('1. create accounts', async () => {
    await signUp(A.page, alice, '00-sign-up');
    await signUp(B.page, bob);
    await signUp(C.page, cara);
    await expect(A.page.getByText('No conversations yet')).toBeVisible();
    await shot(A.page, '01-signed-up');
  });

  test('2. log in from another device', async ({ browser }) => {
    const other = await newSession(browser);
    await other.page.goto('/login');
    await other.page.getByLabel('Email').fill(bob.email);
    await other.page.getByLabel('Password', { exact: true }).fill('wrong-password-123');
    await other.page.getByRole('button', { name: 'Sign in' }).click();
    await expect(other.page.getByRole('alert')).toBeVisible();
    await logIn(other.page, bob);
    await other.ctx.close();
  });

  test('3. search for another user by username', async () => {
    const { page } = A;
    await page.getByRole('button', { name: 'New chat', exact: true }).first().click();
    await page.getByRole('searchbox', { name: 'Search people by username' }).fill(bob.username);
    const result = page.locator('.person', { hasText: bob.name });
    await expect(result).toBeVisible();
    await expect(result).toContainText(`@${bob.username}`);
    await shot(page, '03-search-user');
  });

  test('4. start a private chat', async () => {
    const { page } = A;
    await page.locator('.person', { hasText: bob.name }).click();
    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
    await expect(page.locator('.chat-title')).toHaveText(bob.name);
    await expect(page.getByText(`Say hello to ${bob.first}`)).toBeVisible();
  });

  test('5. send messages between two accounts in real time', async () => {
    // Alice → Bob
    await send(A.page, 'Hi Bob! 👋 Are you around?');
    await expect(convRow(B.page, alice.name)).toBeVisible();
    await expect(convRow(B.page, alice.name)).toHaveAttribute('aria-label', /1 unread/);
    await expect(convRow(B.page, alice.name)).toContainText('Hi Bob!');
    await openChat(B.page, alice.name);
    await expect(bubble(B.page, 'Are you around?')).toBeVisible();

    // Read receipt reaches Alice
    await expect(bubble(A.page, 'Are you around?').getByLabel('Read')).toBeVisible();

    // Typing indicator, then Bob → Alice
    await composer(B.page).pressSequentially('Hey Alice, all good', { delay: 40 });
    await expect(A.page.locator('.chat-status')).toHaveText('typing…');
    await composer(B.page).press('Enter');
    await expect(bubble(A.page, 'Hey Alice, all good')).toBeVisible();
    await expect(A.page.locator('.chat-status')).not.toHaveText('typing…');

    // Reply to a message
    const bobsMsg = bubble(A.page, 'Hey Alice, all good');
    await bobsMsg.hover();
    await bobsMsg.getByRole('button', { name: 'Reply' }).click();
    await expect(A.page.locator('.composer-context')).toContainText(`Replying to ${bob.name}`);
    await send(A.page, 'Great to hear!');
    await expect(bubble(B.page, 'Great to hear!').locator('.quote')).toContainText('Hey Alice, all good');

    // Edit a message
    await messageAction(A.page, 'Are you around?', 'Edit');
    await expect(A.page.locator('.composer-context')).toContainText('Editing message');
    await composer(A.page).fill('Hi Bob! 👋 Are you free on Saturday?');
    await composer(A.page).press('Enter');
    await expect(bubble(B.page, 'Are you free on Saturday?')).toContainText('edited');

    // Delete a message for everyone
    await send(A.page, 'oops, wrong chat');
    await expect(bubble(B.page, 'oops, wrong chat')).toBeVisible();
    await messageAction(A.page, 'oops, wrong chat', 'Delete for everyone');
    await A.page.getByRole('dialog').getByRole('button', { name: 'Delete for everyone' }).click();
    await expect(log(A.page).getByText('You deleted this message')).toBeVisible();
    await expect(log(B.page).getByText('This message was deleted')).toBeVisible();
    await expect(log(B.page).getByText('oops, wrong chat')).toHaveCount(0);
    await expect(convRow(B.page, alice.name)).toContainText('This message was deleted');

    // Search inside the conversation
    await B.page.getByRole('button', { name: 'Search in conversation' }).click();
    await B.page.getByRole('searchbox', { name: 'Search messages' }).fill('saturday');
    await expect(B.page.locator('.search-result')).toHaveCount(1);
    await B.page.locator('.search-result').click();
    await expect(bubble(B.page, 'Are you free on Saturday?').locator('mark.search-hit')).toHaveText('Saturday');
    await B.page.getByRole('button', { name: 'Close search' }).click();

    await shot(A.page, '05-private-chat-alice');
    await shot(B.page, '05-private-chat-bob');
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

    // Bob sees the new group appear instantly
    await expect(convRow(B.page, GROUP)).toBeVisible();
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
    await shot(page, '07-group-info');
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

    // History from before Cara joined stays private to earlier members
    await expect(C.page.locator('.system-msg', { hasText: 'created the group' })).toHaveCount(0);

    await send(C.page, 'Count me in! 🧺');
    await send(B.page, "I'll bring lemonade 🍋");
    for (const p of [A.page]) {
      await expect(bubble(p, 'Count me in!').locator('.msg-sender')).toHaveText(cara.name);
      await expect(bubble(p, 'bring lemonade').locator('.msg-sender')).toHaveText(bob.name);
    }
    await expect(bubble(B.page, 'Count me in!').locator('.msg-sender')).toHaveText(cara.name);
    await expect(bubble(C.page, 'bring lemonade').locator('.msg-sender')).toHaveText(bob.name);
    await shot(A.page, '08-group-chat');
  });

  test('8b. admins manage members, members can leave', async () => {
    // Alice makes Bob an admin, Bob renames the group, Cara leaves.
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
    await expect(convRow(C.page, GROUP)).toHaveCount(0);
    await expect(page.locator('.system-msg', { hasText: `${cara.name} left the group` })).toBeVisible();
  });

  test('8c. profile pictures, photos and emoji', async () => {
    const IMAGE = 'public/icon-512.png';

    // Bob edits his profile and picture; Alice sees the change live.
    await B.page.locator('.me-btn').click();
    const settings = B.page.getByRole('dialog', { name: 'Settings' });
    await settings.locator('input[type=file]').setInputFiles(IMAGE);
    await expect(B.page.getByText('Profile picture updated')).toBeVisible();
    await settings.getByLabel('About').fill('Weekend picnic organiser');
    await settings.getByRole('button', { name: 'Save changes' }).click();
    await expect(B.page.getByText('Profile saved')).toBeVisible();
    await settings.getByRole('button', { name: 'Back' }).click();
    await expect(convRow(A.page, bob.name).locator('img')).toBeVisible();

    await openChat(A.page, bob.name);
    await A.page.locator('.chat-who').click();
    await expect(A.page.locator('.info-panel')).toContainText('Weekend picnic organiser');
    await A.page.locator('.info-panel').getByRole('button', { name: 'Close' }).click();

    // Alice sends a photo with a caption.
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

    // Emoji picker
    await A.page.getByRole('button', { name: 'Emoji', exact: true }).click();
    await A.page.getByRole('searchbox', { name: 'Search emoji' }).fill('party');
    await A.page.locator('.emoji-grid button', { hasText: '🎉' }).first().click();
    await expect(composer(A.page)).toHaveValue('🎉');
    await composer(A.page).press('Enter');
    await expect(B.page.locator('.bubble.jumbo', { hasText: '🎉' })).toBeVisible();
    await shot(B.page, '08c-photo-and-emoji');

    // Group picture (admin only) shows up for the other members.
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
    await expect(page.locator('.chat-title')).toHaveText(`${GROUP}!`);
    await expect(bubble(page, 'Count me in!')).toBeVisible();
    await expect(convRow(page, bob.name)).toBeVisible();
    await openChat(page, bob.name);
    await expect(bubble(page, 'Are you free on Saturday?')).toBeVisible();
    await expect(bubble(page, 'Great to hear!')).toBeVisible();
  });

  test('10. log out and log back in', async () => {
    const { page } = A;
    await page.locator('.sidebar').getByRole('button', { name: 'More options' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
    await logIn(page, alice);
    await expect(convRow(page, bob.name)).toBeVisible();
    await expect(convRow(page, `${GROUP}!`)).toBeVisible();
  });

  test('11. responsive layout on desktop, iPad and phone', async ({ browser }) => {
    const storageState = await A.ctx.storageState();
    const sizes = [
      { name: 'desktop', viewport: { width: 1440, height: 900 }, touch: false },
      { name: 'ipad-portrait', viewport: { width: 820, height: 1180 }, touch: true },
      { name: 'ipad-landscape', viewport: { width: 1180, height: 820 }, touch: true },
      { name: 'phone', viewport: { width: 390, height: 844 }, touch: true },
    ];
    for (const s of sizes) {
      const ctx = await browser.newContext({
        storageState,
        viewport: s.viewport,
        hasTouch: s.touch,
        isMobile: s.name === 'phone',
        deviceScaleFactor: 2,
      });
      const page = await ctx.newPage();
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Chats' })).toBeVisible();
      await expect(convRow(page, bob.name)).toBeVisible();
      await shot(page, `11-${s.name}-list`);

      await convRow(page, bob.name).click();
      await expect(bubble(page, 'Great to hear!')).toBeVisible();
      const sidebar = page.locator('.sidebar');
      if (s.name === 'phone') {
        await expect(sidebar).toBeHidden();
        await expect(page.getByRole('button', { name: 'Back to chats' })).toBeVisible();
      } else {
        await expect(sidebar).toBeVisible();
      }
      // Nothing should overflow sideways.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      // Composer is reachable and usable.
      await expect(composer(page)).toBeVisible();
      await shot(page, `11-${s.name}-chat`);

      if (s.name === 'phone') {
        // Long-press a message to open the action sheet.
        const target = page.locator('.msg-row.in', { hasText: 'Hey Alice, all good' }).locator('.bubble');
        await target.dispatchEvent('contextmenu');
        await expect(page.getByRole('menu', { name: 'Message actions' })).toBeVisible();
        await shot(page, '11-phone-actions');
        await page.getByRole('menuitem', { name: 'Reply' }).click();
        await expect(page.locator('.composer-context')).toBeVisible();

        await page.getByRole('button', { name: 'Back to chats' }).click();
        await expect(sidebar).toBeVisible();
        await expect(page.locator('.chat')).toBeHidden();
      }
      await ctx.close();
    }
  });

  test('dark mode looks right', async ({ browser }) => {
    const ctx = await browser.newContext({
      storageState: await A.ctx.storageState(),
      viewport: DESKTOP,
      colorScheme: 'dark',
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    await page.goto('/');
    await convRow(page, `${GROUP}!`).click();
    await expect(bubble(page, 'Count me in!')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await shot(page, '12-dark-mode');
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
