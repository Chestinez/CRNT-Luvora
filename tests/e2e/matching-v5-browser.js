import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { createV5TestApp } from '../v5-test-app.js';
import { dispatch } from '../discovery-dispatch.js';

const {app,close}=await createV5TestApp();
let browser;
try {
  browser=await chromium.launch(process.env.DISCOVERY_CHROME ? {executablePath:process.env.DISCOVERY_CHROME} : {});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const origin='http://127.0.0.1:3195';
  const assets=new Map([['/matching-v5-lab.html','text/html'],['/matching-v5-lab.css','text/css'],['/matching-v5-lab.js','text/javascript']]);
  await page.route(origin+'/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(assets.has(url.pathname))return route.fulfill({contentType:assets.get(url.pathname),
      body:await readFile(new URL('../../public'+url.pathname,import.meta.url),'utf8')});
    if(!url.pathname.startsWith('/api/matching-v5/'))return route.fulfill({status:404});
    const {status,headers,value}=await dispatch(app,req.method(),url.pathname,{body:req.postDataJSON(),headers:await req.allHeaders()});
    await route.fulfill({status,json:value,headers:headers['set-cookie'] ? {'set-cookie':[headers['set-cookie']].flat()[0]} : {}});
  });
  await page.goto(origin+'/matching-v5-lab.html');
  await expect(page.getByRole('status')).toHaveText('Ready');
  await expect(page.locator('article').first()).toBeVisible();
  assert.ok(await page.locator('article').count() <= 12);
  assert.ok(await page.locator('body').evaluate(body=>body.scrollWidth<=390));
  const first=page.locator('article').first();
  const title=await first.locator('h3').innerText();
  await first.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.locator('#events')).toContainText('save');
  await page.getByRole('button',{name:'Advance 7 days'}).click();
  await expect(page.locator('#state')).toContainText('Day 17');
  await page.getByRole('checkbox',{name:'Learn from actions'}).uncheck();
  await expect(page.locator('article').first()).toContainText('Structured');
  await page.setViewportSize({width:1280,height:900});
  await page.getByRole('checkbox',{name:'Learn from actions'}).check();
  const card=page.locator('article').filter({has:page.getByRole('heading',{name:title,exact:true})});
  await card.getByRole('button',{name:'Block'}).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button',{name:'Reset taste'}).click();
  await expect(page.locator('#state')).toContainText('recorded events');
  console.log('V5 Chromium passed cold feed, mobile layout, save, day advance, opt-out, desktop, block, and reset.');
} finally {await browser?.close();await close();}

