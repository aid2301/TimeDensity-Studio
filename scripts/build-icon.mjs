import fs from 'node:fs';
import {chromium} from 'playwright';
// Render the app icon at Windows display sizes with transparent rounded corners.
const icon=fs.readFileSync('assets/app-icon.png').toString('base64');
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  const page=await browser.newPage({deviceScaleFactor:1});
  const sizes=[16,24,32,48,64,128,256]; const frames=[];
  await page.setContent(`<style>html,body{margin:0;background:transparent}img{display:block;width:100vw;height:100vh;border-radius:21%}</style><img src="data:image/png;base64,${icon}" alt="">`);
  for(const size of sizes) {
    await page.setViewportSize({width:size,height:size});
    frames.push(await page.screenshot({omitBackground:true}));
  }
  const header=Buffer.alloc(6+16*sizes.length);header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
  let offset=header.length;
  frames.forEach((frame,i)=>{const start=6+i*16;header[start]=sizes[i]===256?0:sizes[i];header[start+1]=header[start];header.writeUInt16LE(1,start+4);header.writeUInt16LE(32,start+6);header.writeUInt32LE(frame.length,start+8);header.writeUInt32LE(offset,start+12);offset+=frame.length;});
  fs.writeFileSync('assets/app-icon.ico',Buffer.concat([header,...frames]));
  console.log('Created seven-resolution ICO from assets/app-icon.png');
} finally {await browser.close();}
