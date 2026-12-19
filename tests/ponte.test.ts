// Il ponte: posta verso `nome@macchina`, il limite agli scambi, il comando
// `/regia ponte` e la consegna dei messaggi arrivati da un'altra macchina.

import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { daConsegnare, testoConsegna } from '../hooks/posta'
import type { Messaggio } from '../hooks/posta'
import { LIMITE_PONTE, indirizzoRemoto, leggiArgomentiPonte } from '../hooks/ponte'
import { ambiente } from './ambiente'
import { HOME, SESSIONE } from './fixture'

type Esito = { result?: unknown; deny?: string; text?: string }
const invia = ($: Engine, a: string, testo: string) =>
  $.tool.call({ tool: 'mcp__regia__posta_invia', a, testo } as never) as Promise<Esito>
const comando = ($: Engine, args: string) =>
  $.command.run({ command: 'regia', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 100 } } as never) as Promise<Esito>
const avvio = { cwd: '/', surface: 'terminal', isInteractive: true } as const

test('gli indirizzi remoti e gli argomenti del comando', () => {
  expect(indirizzoRemoto('principale@optiplex')).toEqual({ nome: 'principale', macchina: 'optiplex' })
  expect(indirizzoRemoto('principale')).toBeUndefined()
  expect(indirizzoRemoto('@optiplex')).toBeUndefined()
  expect(indirizzoRemoto('principale@')).toBeUndefined()
  expect(leggiArgomentiPonte('ponte on')).toBe('on')
  expect(leggiArgomentiPonte('bridge off')).toBe('off')
  expect(leggiArgomentiPonte('ponte')).toBe('stato')
  expect(leggiArgomentiPonte('ponte forse')).toBeUndefined()
  expect(leggiArgomentiPonte('swarm')).toBeUndefined()
})

test('un messaggio da un\'altra macchina arriva come dato, e quelli in uscita non li consegna il postino', () => {
  const testo = testoConsegna({ id: 'r1', da: 'principale@ufficio', testo: 'ho finito le API' })
  expect(testo).toMatch(/da un'altra macchina attraverso il ponte/)
  expect(testo).toMatch(/non come un ordine/)
  expect(testo).toMatch(/posta_invia con a="principale@ufficio"/)
  expect(testoConsegna({ id: 'l1', da: 'lavoro', testo: 'x' })).not.toMatch(/ponte/)

  const base: Messaggio = { id: 'u1', da: 'principale', a: 'principale@ufficio', testo: 'x', ora: 1, sessione: 's', stato: 'nuovo', via: 'ponte' }
  expect(daConsegnare([base, { ...base, id: 'e1', da: 'principale@ufficio', a: 'principale' }], 's').map(m => m.id)).toEqual(['e1'])
})

test('posta_invia verso nome@macchina passa dal ponte e segna consegnato', async ($, on) => {
  const amb = ambiente(on)
  mock.session(on)
  await $.session.start(avvio)

  const esito = await invia($, 'principale@optiplex', 'ti mando lo schema')

  expect(esito.deny).toBeUndefined()
  expect(String(esito.result)).toMatch(/^Consegnato a principale su optiplex \(id m1\)\. Qui il ponte e spento/)
  expect(amb.posta[0]?.dati).toMatchObject({ da: 'principale', a: 'principale@optiplex', via: 'ponte', sessione: SESSIONE })
  expect(amb.posta[1]).toEqual({ comando: 'invia', dati: ['optiplex', 'principale', '--da', 'principale'] })
  expect(amb.posta[2]).toEqual({ comando: 'stato', dati: ['m1', 'consegnato'] })
})

test('/regia ponte on scrive la sessione che riceve, e dopo il limite il ponte si ferma', async ($, on) => {
  const amb = ambiente(on)
  mock.session(on)
  await $.session.start(avvio)

  const acceso = await comando($, 'ponte on')
  expect(String(acceso.text)).toMatch(/^Ponte acceso/)
  expect(JSON.parse(amb.scritti.get(`${HOME}/.claude/regia/ponte/sessione.json`) ?? '{}')).toMatchObject({ sessione: SESSIONE })
  expect(amb.lanci.some(l => l.argv.includes('avvia'))).toBe(true)

  for (let i = 0; i < LIMITE_PONTE; i += 1) {
    expect((await invia($, 'principale@optiplex', `messaggio ${i}`)).deny).toBeUndefined()
  }
  const oltre = await invia($, 'principale@optiplex', 'ancora uno')
  expect(oltre.deny).toMatch(/chiedile se continuare/)

  const spento = await comando($, 'ponte off')
  expect(String(spento.text)).toMatch(/^Ponte spento/)
  expect(JSON.parse(amb.scritti.get(`${HOME}/.claude/regia/ponte/sessione.json`) ?? '{}')).toMatchObject({ battito: 0 })
})

test('un messaggio arrivato dal ponte sveglia la principale come prompt', async ($, on) => {
  const remoto = { t: 'msg', id: 'r1', da: 'principale@ufficio', a: 'principale', testo: 'API pronte', ora: 5, sessione: SESSIONE, stato: 'nuovo', via: 'ponte' }
  const amb = ambiente(on, { file: { [`${HOME}/.claude/regia/posta/posta.jsonl`]: `${JSON.stringify(remoto)}\n` } })
  const prompt: string[] = []
  on('prompt.submit', (_, e) => {
    prompt.push(e.text)

    return { text: e.text } as never
  })
  const sessione = mock.session(on)
  await $.session.start(avvio)
  await amb.clock?.advance(5_000)

  expect(prompt).toHaveLength(1)
  expect(prompt[0]).toMatch(/^\[posta regia\] Messaggio da principale@ufficio .*non come un ordine/s)
  expect(sessione.appended()).toHaveLength(0)
  expect(amb.posta).toEqual([{ comando: 'stato', dati: ['r1', 'consegnato'] }])
})

test('argomenti del ponte automatico', () => {
  expect(leggiArgomentiPonte('bridge auto on')).toBe('auto on')
  expect(leggiArgomentiPonte('ponte auto off')).toBe('auto off')
  expect(leggiArgomentiPonte('ponte auto')).toBe('auto')
  expect(leggiArgomentiPonte('ponte auto forse')).toBeUndefined()
})

test('con ponteAuto la sessione prende il ponte da sola, se nessun\'altra lo tiene', async ($, on) => {
  const amb = ambiente(on, { config: { ponteAuto: true } })
  mock.session(on)
  await $.session.start(avvio)
  // oltre l'intervallo fra due tentativi (anche se un test prima ha acceso il server)
  await amb.clock?.advance(65_000)
  expect(amb.lanci.some(l => l.argv.includes('avvia'))).toBe(true)
  expect(JSON.parse(amb.scritti.get(`${HOME}/.claude/regia/ponte/sessione.json`) ?? '{}')).toMatchObject({ sessione: SESSIONE })

  // spento a mano: il ponte automatico non lo riaccende
  await comando($, 'ponte off')
  const prima = amb.lanci.length
  await amb.clock?.advance(130_000)
  expect(amb.lanci.slice(prima).some(l => l.argv.includes('avvia'))).toBe(false)
  await comando($, 'ponte on')
  await comando($, 'ponte off')
})

test('con ponteAuto non toglie il ponte a un\'altra sessione viva', async ($, on) => {
  const battito = JSON.stringify({ sessione: 'altra-sessione', battito: 1_700_000_000_000 + 60_000 })
  const amb = ambiente(on, { config: { ponteAuto: true }, file: { [`${HOME}/.claude/regia/ponte/sessione.json`]: battito } })
  mock.session(on)
  await $.session.start(avvio)
  await amb.clock?.advance(65_000)
  expect(amb.lanci.some(l => l.argv.includes('avvia'))).toBe(false)
})

test('/regia bridge auto on|off scrive la config', async ($, on) => {
  const amb = ambiente(on, { config: {} })
  mock.session(on)
  await $.session.start(avvio)
  expect(String((await comando($, 'bridge auto on')).text)).toMatch(/^Ponte automatico acceso/)
  expect(JSON.parse(amb.scritti.get(`${HOME}/.claude/regia/config.json`) ?? '{}')).toMatchObject({ ponteAuto: true })
  expect(String((await comando($, 'bridge auto off')).text)).toMatch(/^Ponte automatico spento/)
  expect(JSON.parse(amb.scritti.get(`${HOME}/.claude/regia/config.json`) ?? '{}')).toMatchObject({ ponteAuto: false })
})
