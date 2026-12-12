import { expect, it } from 'vitest'
import { exportStream } from './export-stream'

function* records() {
  yield { id: 1 }
  yield { id: 2 }
}

it('shares export slots across formats and releases on abort, cancel, failure and completion', async () => {
  const client = new AbortController()
  const open = () => exportStream(records(), true, new AbortController().signal)
  const first = exportStream(records(), false, client.signal)
  const second = open()
  expect(open()).toBeNull()
  client.abort()
  await expect(new Response(first).text()).rejects.toThrow()
  function* broken() {
    yield 1n
  }
  await expect(new Response(exportStream(broken(), false, new AbortController().signal)).text()).rejects.toThrow()
  await expect(new Response(open()).json()).resolves.toEqual([...records()])
  await expect(new Response(open()).json()).resolves.toEqual([...records()])
  await second?.cancel()
  const third = open()
  const fourth = open()
  expect(fourth).not.toBeNull()
  await third?.cancel()
  await fourth?.cancel()
})
