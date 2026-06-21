import { CodexDetail } from '@muses/desktop'

const characterEntry: any = {
  id: 'c1',
  kind: 'character',
  name: '林秋',
  version: 3,
  aliases: ['秋娃', '铜牌少年'],
  tags: ['主角', '矿城'],
  status: 'active',
  revealChapter: 0,
  visibilityRange: [1, 41],
  description: '柴山矿奴出身，第一夜得到铜牌。',
  notes: '弧线：怯懦 → 直面。',
  links: [],
  source: 'extracted',
  legacyKeys: [],
  data: {
    role: 'protagonist',
    motivation: { surface: '替师父讨说法', hidden: '只想逃离矿城' },
    weaknesses: ['遇血光发抖'],
    blindSpots: ['不知楚昭身份'],
    quirkAllowlist: ['摸铜牌'],
    signatureTics: ['低头不回头'],
    voice: {
      forbiddenWords: ['卧槽'],
      catchphrases: ['别回头'],
      dialectHints: ['矿城土音'],
      sentenceLength: 'short',
      formalityLevel: 2,
    },
    growthArc: { initialFlaw: '怯懦', currentStage: '学会直面', milestoneChapters: [3, 12, 27] },
    knownInfo: ['铜牌能开暗门'],
    unknownInfo: ['铜牌另有一半'],
    currentLocation: '柴山矿城 · 七号门',
    currentState: '通缉中',
    contrastDetail: '别人下矿带灯，他带铜牌。',
  },
}

const cheatEntry: any = {
  id: 'ch1',
  kind: 'cheat',
  name: '铜牌',
  version: 2,
  aliases: [],
  tags: ['金手指'],
  status: 'active',
  revealChapter: 0,
  description: '矿城信物，可开矿道暗门。',
  links: [],
  source: 'manual',
  legacyKeys: [],
  data: {
    cheatType: 'bestowed',
    maxLevel: 9,
    abilities: ['开矿道暗门', '夜视'],
    usageConstraints: ['需铜牌在身', '白日失效'],
    sideEffects: ['用后耳鸣'],
  },
}

export const Character = () => (
  <div style={{ width: 680, height: 640 }}>
    <CodexDetail bookId="demo" entry={characterEntry} />
  </div>
)

export const Cheat = () => (
  <div style={{ width: 680, height: 640 }}>
    <CodexDetail bookId="demo" entry={cheatEntry} />
  </div>
)
