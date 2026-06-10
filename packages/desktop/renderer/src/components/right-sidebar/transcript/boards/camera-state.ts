// camera-state.ts — pure. DOM scrolling/swiping reacts to this state; it never
// reads the DOM. Spec D3/§9.2: any manual action stops ALL auto-motion until
// the user explicitly clicks 回到直播; run end parks in manual forever.
import type { BoardId } from './boards-view'

export interface CameraState {
  mode: 'following' | 'manual'
  board: BoardId
}

export type CameraEvent =
  | { type: 'live-board-changed'; board: BoardId }
  | { type: 'user-gesture'; board?: BoardId }
  | { type: 'back-to-live'; liveBoard: BoardId }
  | { type: 'run-ended' }

export const CAMERA_INITIAL: CameraState = { mode: 'following', board: 'prose' }

export function cameraReduce(s: CameraState, e: CameraEvent): CameraState {
  switch (e.type) {
    case 'live-board-changed':
      return s.mode === 'following' ? { ...s, board: e.board } : s
    case 'user-gesture':
      return { mode: 'manual', board: e.board ?? s.board }
    case 'back-to-live':
      return { mode: 'following', board: e.liveBoard }
    case 'run-ended':
      return { ...s, mode: 'manual' }
  }
}
