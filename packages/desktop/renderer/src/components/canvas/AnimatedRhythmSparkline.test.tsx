// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { AnimatedRhythmSparkline } from './AnimatedRhythmSparkline'

afterEach(() => {
  cleanup()
})

describe('AnimatedRhythmSparkline', () => {
  it('renders an svg with a stroke path and a dot circle', () => {
    const { container } = render(<AnimatedRhythmSparkline progress={0.5} />)
    const svg = container.querySelector('svg.ars-svg')
    expect(svg).toBeInTheDocument()
    expect(container.querySelector('path.ars-stroke')).toBeInTheDocument()
    expect(container.querySelector('circle.ars-dot')).toBeInTheDocument()
  })

  it('positions the dot horizontally at progress * width', () => {
    const { container } = render(<AnimatedRhythmSparkline progress={0.25} />)
    const dot = container.querySelector('circle.ars-dot') as SVGCircleElement
    // viewBox width 320, progress 0.25 → cx ≈ 80
    expect(Number(dot.getAttribute('cx'))).toBeCloseTo(80, 0)
  })

  it('clamps progress below 0 to 0', () => {
    const { container } = render(<AnimatedRhythmSparkline progress={-1} />)
    const dot = container.querySelector('circle.ars-dot') as SVGCircleElement
    expect(Number(dot.getAttribute('cx'))).toBeCloseTo(0, 0)
  })

  it('clamps progress above 1 to 1', () => {
    const { container } = render(<AnimatedRhythmSparkline progress={2} />)
    const dot = container.querySelector('circle.ars-dot') as SVGCircleElement
    expect(Number(dot.getAttribute('cx'))).toBeCloseTo(320, 0)
  })
})
