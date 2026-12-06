import {test,expect} from '@playwright/test';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStage,encode58} from '../server.mjs';

for (const provider of ['phantom','solflare']) {
  test(provider+' synthetic sign-in and logout',async ({page})=>{
    const dir=mkdtempSync(join(tmpdir(),'gnist-wallet-browser-'));
    const {publicKey,privateKey}=generateKeyPairSync('ed25519');
    const wallet=encode58(publicKey.export({format:'der',type:'spki'}).subarray(-32));
    writeFileSync(join(dir,'owner-wallet'),wallet,{mode:0o600});
    const app=createStage({dir,port:0,baseHealth:async()=>({service:'BASE',status:'healthy'})});
    try {
      const origin='http://127.0.0.1:'+(await app.listen()).port;
      await page.exposeFunction('mockSign',bytes=>Array.from(sign(null,Buffer.from(bytes),privateKey)));
      await page.addInitScript(({provider,wallet})=>{
        const key={toString:()=>wallet};
        const mock={publicKey:key,connect:async()=>({publicKey:key}),
          signMessage:async message=>({signature:new Uint8Array(await window.mockSign(Array.from(message)))})};
        if(provider==='phantom') window.phantom={solana:mock};
        else window.solflare=mock;
      },{provider,wallet});
      await page.goto(origin);
      await expect(page.locator('#signin')).toBeEnabled();
      await page.selectOption('#provider',provider);
      await page.click('#signin');
      await expect(page.locator('#status')).toHaveText('Authenticated');
      await expect(page.locator('#workspace')).toBeVisible();
      await expect(page.locator('#identity')).toContainText('owner');
      await expect(page.locator('#base')).toContainText('healthy');
      await page.click('#logout');
      await expect(page.locator('#status')).toHaveText('Signed out');
      await expect(page.locator('#workspace')).toBeHidden();
      await expect(page.locator('#login')).toBeVisible();
    } finally {
      await page.goto('about:blank').catch(()=>{});
      await new Promise(resolve=>app.server.close(resolve));
      rmSync(dir,{recursive:true,force:true});
    }
  });
}
