import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const base = process.env.STAGING_UI || 'http://127.0.0.1:4173'
const api = process.env.STAGING_API || 'http://127.0.0.1:8000'
const browser = await chromium.launch({headless:true})
const password = 'staging-test-password-only'
const suffix = Date.now()
const errors=[]
async function request(path, token, body, method='POST') {
  const r=await fetch(api+path,{method:body===undefined?'GET':method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)})
  assert.ok(r.ok, path+' '+r.status+' '+(r.ok?'':await r.text()))
  return r.json()
}
try {
  const customer = await request('/api/auth/register',null,{name:'Staging Owner',email:'owner'+suffix+'@example.com',phone:'9876543210',password,role:'customer'})
  const driver = await request('/api/auth/register',null,{name:'Staging Driver',email:'driver'+suffix+'@example.com',phone:'9876543211',password,role:'driver',vehicle_type:'truck',capacity_kg:5000})
  const page=await browser.newPage()
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(base)
  await page.getByRole('button',{name:'I already have an account'}).click()
  await page.locator('input[name=email]').fill(customer.user.email)
  await page.locator('input[name=password]').first().fill(password)
  await page.getByRole('button',{name:'Sign in',exact:false}).first().click()
  await page.getByRole('heading',{name:/Staging/}).waitFor()
  await page.getByRole('button',{name:'Book a truck'}).first().click()
  await page.locator('input[name=pickup]').fill('Dabra')
  await page.locator('input[name=destination]').fill('Gwalior')
  await page.locator('input[name=goods_type]').fill('Staging boxes')
  await page.locator('input[name=weight_kg]').fill('500')
  await page.getByRole('button',{name:/Post transport request/}).click()
  await page.getByRole('heading',{name:/Dabra.*Gwalior/}).waitFor()
  const jobs=await request('/api/bookings',customer.token)
  assert.equal(jobs.length,1)
  const path='/api/bookings/'+jobs[0].id
  await request(path+'/accept',driver.token,{})
  await request(path+'/demo-autopay',customer.token,{enabled:true})
  for(const kind of ['start','delivery']){
    const code=await request(path+'/otp',customer.token,{kind})
    await request(path+'/verify-otp',driver.token,{kind,code:code.demo_code})
  }
  const docs=await request(path+'/documents',customer.token)
  assert.equal(docs.length,2)
  const pdf=await fetch(api+docs[0].download_url,{headers:{Authorization:'Bearer '+customer.token}})
  assert.ok(pdf.ok)
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-')
  assert.equal((await request(path+'/demo-autopay',customer.token)).review_required,true)
  await page.reload()
  assert.deepEqual(errors,[])
  console.log('Browser login, booking creation, OTP trip lifecycle, document retrieval and review hold passed.')
} finally { await browser.close() }
