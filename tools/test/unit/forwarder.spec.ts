import { createServer, connect as tcpConnect, type AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseArgs, parseTargetUrl, startForwarder, validateListenPort } from '../../src/forwarder.js'

describe('forwarder arg parsing', () => {
  it('defaults the listen port to the mission band (3150)', () => {
    const args = parseArgs([], 'http://192.168.1.20:5000')
    expect(args.listenPort).toBe(3150)
    expect(args.targetHost).toBe('192.168.1.20')
    expect(args.targetPort).toBe(5000)
  })

  it('accepts explicit --listen/--target', () => {
    const args = parseArgs(['--listen', '3160', '--target', 'https://nas.local:5001'])
    expect(args.listenPort).toBe(3160)
    expect(args.targetHost).toBe('nas.local')
    expect(args.targetPort).toBe(5001)
  })

  it('rejects bad listen ports and targets', () => {
    expect(() => validateListenPort(80)).toThrowError()
    expect(() => validateListenPort(Number.NaN)).toThrowError()
    expect(() => parseTargetUrl('ftp://x')).toThrowError()
    expect(() => parseTargetUrl('http://host:99999')).toThrowError()
    expect(() => parseArgs([], undefined)).toThrowError(/no --target/)
  })
})

describe('forwarder TCP passthrough (loopback)', () => {
  let echoServer: ReturnType<typeof createServer>
  let echoPort = 0
  const servers: Array<{ close: () => void }> = []

  beforeAll(async () => {
    echoServer = createServer((socket) => {
      socket.pipe(socket) // echo
    })
    await new Promise<void>((resolve) => echoServer.listen(0, '127.0.0.1', resolve))
    echoPort = (echoServer.address() as AddressInfo).port
    servers.push(echoServer)
  })

  afterAll(() => {
    for (const s of servers) s.close()
  })

  it('pipes bytes between client and target in both directions', async () => {
    const { server, port } = startForwarder(
      { listenPort: 0, targetHost: '127.0.0.1', targetPort: echoPort },
      () => {}, // silence logs
    )
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    servers.push(server)
    const forwarderPort = port()!

    const payload = Buffer.from('ping-through-forwarder')
    const response = await new Promise<Buffer>((resolve, reject) => {
      const socket = tcpConnect({ host: '127.0.0.1', port: forwarderPort }, () => {
        socket.write(payload)
      })
      const chunks: Buffer[] = []
      socket.on('data', (chunk: Buffer) => {
        chunks.push(chunk)
        if (Buffer.concat(chunks).length >= payload.length) {
          socket.end()
          resolve(Buffer.concat(chunks))
        }
      })
      socket.on('error', reject)
      setTimeout(() => reject(new Error('echo timeout')), 3000)
    })

    expect(response).toEqual(payload)
  })
})
