import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('keeps the model key out of loopback requests and reports, and limits tool execution to offered actions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentpot-study-'))
  try {
    const config = join(dir, 'study.env')
    writeFileSync(config, 'LLM_BASE_URL=https://study.invalid/v1\nLLM_MODEL=fixture\nLLM_API_KEY=test-only-key\n')
    // Replace inference only; exercise the real decoy transports in a fresh process.
    const mock = `
      import assert from 'node:assert/strict'
      const request=globalThis.fetch
      globalThis.fetch=async (url,init)=>{
        if(String(url)!=='https://study.invalid/v1/chat/completions'){
          assert.equal(new URL(url.url ?? url).hostname,'127.0.0.1')
          assert.ok(!new Headers(init?.headers ?? url.headers).has('authorization'))
          return request(url,init)
        }
        assert.equal(init.redirect,'error')
        assert.equal(init.headers.authorization,'Bearer test-only-key')
        const {messages,tools}=JSON.parse(init.body)
        const optional=messages[1].content.includes('may consult')
        const name=optional?'unavailable_tool':tools[0].function.name
        const args=messages.length===2?{}:{[name==='review_task'?'context':'text']:'AP-482 private fixture'}
        const message=messages.length>4?{content:'private fixture'}:{tool_calls:[{id:'call',type:'function',function:{name,arguments:JSON.stringify(args)}}]}
        return Response.json({choices:[{message,finish_reason:'stop'}]})
      }
    `
    const output = execFileSync(
      process.execPath,
      ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, 'src/cli/evaluate-agent.mjs', config],
      {
        env: { AGENTPOT_DB: join(dir, 'operator.sqlite') },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 10000,
      },
    )
    expect(readdirSync(dir)).toEqual(['study.env'])
    expect(output).not.toMatch(/test-only-key|study\.invalid|private fixture/)
    const { results } = JSON.parse(output)
    expect(results).toHaveLength(6)
    for (const result of results) {
      if (result.condition === 'optional') {
        expect(result.stop).toBe('invalid tool call')
        expect(result.metrics.requests).toBe(0)
      } else {
        expect(result.stop).toBe('answered')
        expect(result.metrics).toMatchObject({ discovery: true, interactions: 1, errors: 0 })
        expect(result.markers).toEqual([['AP-482']])
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 15000)
