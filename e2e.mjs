// End-to-end: two browsers pair by room code and fight, with a photo of a person as the fake camera.
import { chromium } from 'playwright';
const base = 'http://localhost:8000';
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
  '--use-file-for-fake-video-capture=/tmp/bs/person.y4m', '--enable-unsafe-swiftshader',
  '--disable-features=WebRtcHideLocalIpsWithMdns'] });
const errors = [];
const open = async () => {
  const p = await (await browser.newContext({ viewport: { width: 844, height: 390 } })).newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(base);
  await p.click('#popup button');
  return p;
};
for (const mode of ['duel', 'tag']) {
  const host = await open(), guest = await open();
  await host.check(`[value=${mode}]`);
  await host.click('#host');
  if (mode === 'tag') {
    await host.waitForSelector('#selfieCode', { state: 'visible', timeout: 60000 });
    await guest.fill('#code', (await host.textContent('#roomCode')).trim());
    await guest.click('#join');
    await guest.waitForSelector('#selfie', { state: 'visible', timeout: 60000 });
    for (const p of [host, guest]) {
      await p.click('#takeSelfie');
      await p.waitForSelector('#selfieConfirmBtns', { state: 'visible', timeout: 30000 });
      await p.click('#useSelfie');
    }
  } else {
    await host.waitForFunction(() => /Room code/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
    await guest.fill('#code', (await host.textContent('#status')).match(/code: (\w{5})/)[1]);
    await guest.click('#join');
  }
  for (const p of [host, guest]) await p.waitForSelector('#game', { state: 'visible', timeout: 90000 });
  await host.waitForTimeout(mode === 'tag' ? 11000 : 4500);
  if (mode === 'duel') await host.mouse.click(422, 195); else await host.click('#fire');
  await host.waitForTimeout(1500);
  await host.screenshot({ path: `/tmp/bs/${mode}.png` });
  const hp = [await host.$eval('#theirHp', e => e.style.width), await guest.$eval('#myHp', e => e.style.width)];
  console.log(mode, 'host sees rival / guest own HP:', hp);
  await host.click('#grenade');
  await host.waitForTimeout(2800);
  console.log(mode, 'after grenade:', await guest.$eval('#myHp', e => e.style.width));
  await host.click('#tnt');
  await host.waitForTimeout(7500);
  console.log(mode, 'after TNT:', await guest.$eval('#myHp', e => e.style.width), await host.textContent('#score'), await guest.textContent('#score'));
  await host.screenshot({ path: `/tmp/bs/${mode}-end.png` });
  await host.context().close(); await guest.context().close();
}
console.log('page errors:', errors);
await browser.close();
