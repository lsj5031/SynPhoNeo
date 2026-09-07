import { describe, expect, it } from 'vitest'
import { assertTestHomePath, photoDir, photoRemotePath } from '../../src/upload/paths.js'

describe('assertTestHomePath (uploader path confinement)', () => {
  it('accepts normal test-home paths', () => {
    expect(assertTestHomePath('/home/Photo/2023/05')).toBe('/home/Photo/2023/05')
    expect(assertTestHomePath('/home/Photo')).toBe('/home/Photo')
  })

  it('rejects everything outside /home', () => {
    for (const bad of [
      '',
      '/',
      '/volume1/photo',
      '/home',
      '/Home/Photo',
      '/homes/x',
      'home/Photo',
      '/etc/passwd',
    ]) {
      expect(() => assertTestHomePath(bad), `should reject: ${bad}`).toThrowError(/path confinement/)
    }
  })

  it('rejects traversal and malformed segments', () => {
    for (const bad of [
      '/home/../etc/passwd',
      '/home/Photo/../../x',
      '/home//Photo',
      '/home/Photo/./x',
      '/home/Photo/x\\y',
      '/home/Photo/\0',
    ]) {
      expect(() => assertTestHomePath(bad), `should reject: ${JSON.stringify(bad)}`).toThrowError(/path confinement/)
    }
  })
})

describe('photoDir / photoRemotePath', () => {
  it('builds /home/Photo/YYYY/MM paths only', () => {
    expect(photoDir(2023, 5)).toBe('/home/Photo/2023/05')
    expect(photoRemotePath(2023, 5, 'IMG_20230512_143001.jpg')).toBe(
      '/home/Photo/2023/05/IMG_20230512_143001.jpg',
    )
  })

  it('zero-pads months', () => {
    expect(photoDir(2017, 1)).toBe('/home/Photo/2017/01')
  })

  it('refuses traversal attempts smuggled via the filename', () => {
    expect(() => photoRemotePath(2023, 5, '../../etc/passwd')).toThrowError()
    expect(() => photoRemotePath(2023, 5, 'a/b.jpg')).toThrowError()
    expect(() => photoRemotePath(2023, 5, '\\evil')).toThrowError()
  })
})
