// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { BoardsModeProvider, useBoardsMode } from './boards-mode'

afterEach(() => { cleanup(); window.localStorage.clear() })

function Probe() { return <span data-testid="mode">{String(useBoardsMode())}</span> }

describe('BoardsModeProvider frozen snapshot', () => {
  it('reads boardsTranscript flag once at mount and freezes it', () => {
    window.localStorage.setItem('parnassus.boardsTranscript', '1')
    render(<BoardsModeProvider><Probe /></BoardsModeProvider>)
    expect(screen.getByTestId('mode')).toHaveTextContent('true')
    // flip after mount — frozen snapshot must NOT change
    window.localStorage.setItem('parnassus.boardsTranscript', '0')
    expect(screen.getByTestId('mode')).toHaveTextContent('true')
  })
})
