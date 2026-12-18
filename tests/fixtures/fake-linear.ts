import { createServer } from 'node:http'
import { once } from 'node:events'

const payload = {
  data: {
    viewer: {
      assignedIssues: {
        nodes: [
          {
            identifier: 'ENG-12',
            title: 'Fix login bug',
            description: 'Fix it',
            url: 'https://linear.app/test/issue/ENG-12',
            state: { name: 'In Progress' }
          }
        ]
      }
    }
  }
}

export interface FakeLinear {
  requests: { authorization: string | undefined; body: string }[]
  endpoint: string
  close: () => Promise<void>
}

export async function fakeLinear(status = 200): Promise<FakeLinear> {
  const requests: { authorization: string | undefined; body: string }[] = []
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    requests.push({ authorization: request.headers.authorization, body })
    response.writeHead(status, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(payload))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture address')
  return {
    requests,
    endpoint: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  }
}
