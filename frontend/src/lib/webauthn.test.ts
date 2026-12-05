/**
 * The browser's side of passkeys is the shared account module's since konten 1.4.0 (`vendor/nexkonten/webauthn`). Here:
 * that it reads nexpaper's options as the server sends them (one JSON text, base64url for every binary field).
 */
import { creationOptions, requestOptions, toBytes, toText } from '../vendor/nexkonten/webauthn'

describe('WebAuthn options between JSON and the browser', () => {
  it('turns base64url into bytes and back, without padding', () => {
    const bytes = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255])
    const text = toText(bytes.buffer)
    expect(text).not.toMatch(/[+/=]/)
    expect(new Uint8Array(toBytes(text))).toEqual(bytes)
    expect(toText(new Uint8Array([104, 105]).buffer)).toBe('aGk')
  })

  it("makes buffers of challenge, user id and the key lists, from nexpaper's JSON text", () => {
    const creation = creationOptions(
      JSON.stringify({
        challenge: 'aGVsbG8',
        rp: { id: 'paper.example.com', name: 'nexpaper' },
        user: { id: 'bmV4cGFwZXI6MQ', name: 'admin', displayName: 'admin' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        excludeCredentials: [{ id: 'AQID', type: 'public-key' }],
      }),
    )
    expect(new TextDecoder().decode(creation.challenge as ArrayBuffer)).toBe('hello')
    expect(new TextDecoder().decode(creation.user.id as ArrayBuffer)).toBe('nexpaper:1')
    expect(new Uint8Array(creation.excludeCredentials?.[0].id as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]))
    expect(creation.rp.id).toBe('paper.example.com')

    const request = requestOptions(JSON.stringify({ challenge: 'aGVsbG8', rpId: 'paper.example.com', allowCredentials: [{ id: 'AQID', type: 'public-key' }] }))
    expect(new Uint8Array(request.allowCredentials?.[0].id as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]))
    expect(requestOptions(JSON.stringify({ challenge: 'aGVsbG8' })).allowCredentials).toEqual([])
  })
})
