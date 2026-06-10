import { describe, it, expect } from 'vitest'
import { cameraReduce, CAMERA_INITIAL, type CameraState } from './camera-state'

describe('camera state machine', () => {
  it('follows stage hints while following', () => {
    let s: CameraState = CAMERA_INITIAL // { mode: 'following', board: 'prose' }
    s = cameraReduce(s, { type: 'live-board-changed', board: 'plan' })
    expect(s).toEqual({ mode: 'following', board: 'plan' })
  })

  it('any user gesture takes over permanently until 回到直播', () => {
    let s = cameraReduce(CAMERA_INITIAL, { type: 'user-gesture', board: 'review' })
    expect(s.mode).toBe('manual')
    expect(s.board).toBe('review')
    s = cameraReduce(s, { type: 'live-board-changed', board: 'prose' })
    expect(s).toEqual({ mode: 'manual', board: 'review' }) // hint ignored
    s = cameraReduce(s, { type: 'back-to-live', liveBoard: 'prose' })
    expect(s).toEqual({ mode: 'following', board: 'prose' })
  })

  it('user gesture without board change (scroll-up) still takes over', () => {
    const s = cameraReduce(CAMERA_INITIAL, { type: 'user-gesture' })
    expect(s).toEqual({ mode: 'manual', board: 'prose' })
  })

  it('run end forces manual and never re-follows', () => {
    let s = cameraReduce(CAMERA_INITIAL, { type: 'run-ended' })
    expect(s.mode).toBe('manual')
    s = cameraReduce(s, { type: 'live-board-changed', board: 'review' })
    expect(s.mode).toBe('manual')
  })
})
