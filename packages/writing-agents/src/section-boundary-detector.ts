export type EditableField = 'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'

export interface SectionCheckpoint {
  field: EditableField
  content: string
}

export interface SectionBoundaryDetectorCallbacks {
  onSectionComplete: (checkpoint: SectionCheckpoint) => void
  onPartialUpdate: (field: EditableField, buffer: string, options?: { force?: boolean }) => void
}

export interface ResumeState {
  alreadyComplete: readonly EditableField[]
  activeField: EditableField | null
  activeBuffer: string
}

const MARKER_TO_FIELD: Record<string, EditableField> = {
  story_frame: 'storyFrame',
  volume_map: 'volumeMap',
  roles: 'roles',
  book_rules: 'bookRules',
  pending_hooks: 'pendingHooks',
}

const MARKER_RE = /===\s*SECTION:\s*(\w+)\s*===/i
const MARKER_MAX_LEN = 40

export class SectionBoundaryDetector {
  private readonly cb: SectionBoundaryDetectorCallbacks
  private readonly skipFields: ReadonlySet<EditableField>
  private pendingBuffer = ''
  private activeField: EditableField | null = null
  private sectionBuffer = ''
  private completed: EditableField[] = []

  constructor(callbacks: SectionBoundaryDetectorCallbacks, resume?: ResumeState) {
    this.cb = callbacks
    this.skipFields = new Set(resume?.alreadyComplete ?? [])
    if (resume?.activeField) {
      this.activeField = resume.activeField
      this.sectionBuffer = resume.activeBuffer
      this.completed = [...resume.alreadyComplete]
    }
  }

  feed(chunk: string): void {
    this.pendingBuffer += chunk
    this.drain()
  }

  flush(): void {
    this.drainFinal()
    if (this.activeField !== null) {
      const content = this.sectionBuffer.trim()
      if (!this.skipFields.has(this.activeField)) {
        this.cb.onSectionComplete({ field: this.activeField, content })
      }
      this.completed.push(this.activeField)
      this.activeField = null
      this.sectionBuffer = ''
    }
  }

  flushPartial(): void {
    this.drainFinal()
    if (this.activeField !== null) {
      const content = this.sectionBuffer.trim()
      if (!this.skipFields.has(this.activeField)) {
        this.cb.onPartialUpdate(this.activeField, content, { force: true })
      }
      this.activeField = null
      this.sectionBuffer = ''
    }
  }

  currentField(): EditableField | null {
    return this.activeField
  }

  completedFields(): readonly EditableField[] {
    return this.completed
  }

  private drain(): void {
    while (true) {
      const match = this.pendingBuffer.match(MARKER_RE)
      if (!match || match.index === undefined) {
        const safeLen = Math.max(0, this.pendingBuffer.length - MARKER_MAX_LEN)
        if (safeLen > 0 && this.activeField !== null) {
          this.sectionBuffer += this.pendingBuffer.slice(0, safeLen)
          this.pendingBuffer = this.pendingBuffer.slice(safeLen)
        }
        break
      }

      const markerKey = match[1]!.toLowerCase()
      const field = MARKER_TO_FIELD[markerKey]
      if (!field) {
        this.pendingBuffer = this.pendingBuffer.slice(match.index + match[0].length)
        continue
      }

      const textBefore = this.pendingBuffer.slice(0, match.index)
      this.pendingBuffer = this.pendingBuffer.slice(match.index + match[0].length)
      if (this.pendingBuffer.startsWith('\n')) this.pendingBuffer = this.pendingBuffer.slice(1)

      if (this.activeField !== null) {
        this.sectionBuffer += textBefore
        const content = this.sectionBuffer.trim()
        if (!this.skipFields.has(this.activeField)) {
          this.cb.onSectionComplete({ field: this.activeField, content })
        }
        this.completed.push(this.activeField)
      }

      this.activeField = field
      this.sectionBuffer = ''
    }
  }

  private drainFinal(): void {
    while (true) {
      const match = this.pendingBuffer.match(MARKER_RE)
      if (!match || match.index === undefined) break

      const markerKey = match[1]!.toLowerCase()
      const field = MARKER_TO_FIELD[markerKey]
      if (!field) {
        this.pendingBuffer = this.pendingBuffer.slice(match.index + match[0].length)
        continue
      }

      const textBefore = this.pendingBuffer.slice(0, match.index)
      this.pendingBuffer = this.pendingBuffer.slice(match.index + match[0].length)
      if (this.pendingBuffer.startsWith('\n')) this.pendingBuffer = this.pendingBuffer.slice(1)

      if (this.activeField !== null) {
        this.sectionBuffer += textBefore
        const content = this.sectionBuffer.trim()
        if (!this.skipFields.has(this.activeField)) {
          this.cb.onSectionComplete({ field: this.activeField, content })
        }
        this.completed.push(this.activeField)
      }

      this.activeField = field
      this.sectionBuffer = ''
    }

    if (this.pendingBuffer.length > 0 && this.activeField !== null) {
      this.sectionBuffer += this.pendingBuffer
    }
    this.pendingBuffer = ''
  }
}
