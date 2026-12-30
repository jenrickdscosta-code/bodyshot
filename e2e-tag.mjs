// Two browsers play through the real server. Each fake camera shows a photo of a person
// wearing the OTHER player's marker. Usage: node e2e-tag.mjs <photo-of-person.jpg>
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
const base = process.env.BASE ?? 'http://localhost:8000';
const photo = 'data:image/jpeg;base64,' + readFileSync(process.argv[2]).toString('base64');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors = [];

async function open(markerShown) {
  const page = await (await browser.newContext({ viewport: { width: 844, height: 390 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(({ photo, markerShown }) => {
    const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
    const g = c.getContext('2d');
    navigator.mediaDevices.getUserMedia = async () => {
      const load = src => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.src = src; });
      const person = await load(photo);
      const dic = new window.AR.Dictionary('ARUCO_MIP_36h12');
      const marker = await load('data:image/svg+xml,' + encodeURIComponent(dic.generateSVG(markerShown).replace('<svg ', '<svg width="200" height="200" ')));
      (function paint() {
        g.drawImage(person, 0, 0, 1280, 720);
        if (!window.hideMarker) { g.fillStyle = '#fff'; g.fillRect(598, 338, 84, 84); g.drawImage(marker, 608, 348, 64, 64); }
        setTimeout(paint, 100);
      })();
      return c.captureStream(10);
    };
  }, { photo, markerShown });
  await page.goto(base + '/tag.html');
  await page.click('#popup button');
  return page;
}
const hp = p => p.$eval('#myHp', e => e.style.width);
const wait = ms => new Promise(r => setTimeout(r, ms));

const host = await open(1), guest = await open(0);
await host.fill('#name', 'Alex'); await host.click('#create');
await host.waitForSelector('#room', { state: 'visible', timeout: 60000 });
const code = await host.textContent('#roomCode');
console.log('code', code);
await guest.fill('#name', 'Sam'); await guest.fill('#code', code); await guest.click('#join');
await guest.waitForSelector('#room', { state: 'visible', timeout: 60000 });
console.log(await host.locator('#roster div').allTextContents());
await host.screenshot({ path: '/tmp/bs/lobby.png', fullPage: true });
await host.click('#start');
await wait(14000);
await host.screenshot({ path: '/tmp/bs/battle.png' });

await host.evaluate(() => window.hideMarker = true); await wait(4000);
await host.click('#fire'); await wait(2000);
console.log('no marker -> guest hp', await hp(guest));
await host.evaluate(() => window.hideMarker = false); await wait(2000);
await host.click('#fire'); await wait(2000);
console.log('marker -> guest hp', await hp(guest));
await host.click('#grenade'); await wait(4000);
console.log('grenade -> guest hp', await hp(guest));
await host.click('#tnt'); await wait(8000);
console.log('tnt -> guest hp', await hp(guest), '|', await host.textContent('#banner'), '|', await guest.textContent('#banner'));
await host.click('#again'); await wait(1000);
console.log('again -> lobby shown:', await guest.isVisible('#room'));
console.log('page errors:', errors);
await browser.close();
