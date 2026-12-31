// Drives an installed CTRL through "Check for updates" and "Install", as a person would.
const { chromium } = require('playwright-core')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const ps = command => require('child_process').execFileSync('powershell', ['-NoProfile', '-Command', command]).toString().trim()
const exe = `${process.env.LOCALAPPDATA}\\CTRL\\ctrl.exe`
const version = () => ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`)

;(async () => {
  console.log('installed before:', version())
  require('child_process').spawn(exe, [], {
    detached: true, stdio: 'ignore',
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9222' },
  }).unref()
  let browser
  for (let i = 0; i < 30 && !browser; i++) {
    await sleep(2000)
    browser = await chromium.connectOverCDP('http://127.0.0.1:9222').catch(() => undefined)
  }
  if (!browser) {
    console.log('running:', ps("(Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'ctrl.exe','msedgewebview2.exe' } | ForEach-Object { $_.CommandLine }) -join [char]10") || 'nothing')
    throw new Error('Could not reach the app window')
  }
  const page = browser.contexts()[0].pages()[0]
  page.on('console', m => console.log('app console:', m.text()))
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Check for updates' }).click()
  const dialog = page.locator('dialog[open]')
  await dialog.waitFor({ timeout: 60000 })
  console.log('dialog:', (await dialog.innerText()).replace(/\s+/g, ' '))
  await dialog.getByRole('button', { name: 'Install' }).click()
  console.log('clicked Install')
  for (let i = 0; i < 45; i++) {
    await sleep(2000)
    try {
      const seen = await page.evaluate(() => ({
        dialog: !!document.querySelector('dialog[open]'),
        status: [...document.querySelectorAll('[role=status]')].map(e => e.textContent).join(' | '),
      }))
      console.log(`${i * 2 + 2}s`, JSON.stringify(seen))
    } catch {
      console.log(`${i * 2 + 2}s the app window closed`)
      break
    }
  }
  await sleep(45000)
  console.log('installed after:', version())
  console.log('running:', ps("(Get-Process ctrl -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }) -join ', '") || 'no')
  process.exit(0)
})().catch(e => { console.log('TEST ERROR', e.message); process.exit(1) })
