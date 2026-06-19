import { ReasoningMenu } from '@muses/desktop'

const Wrapper = ({ children }: { children: any }) => (
  <div style={{ position: 'relative', width: 280, height: 320 }}>
    <div style={{ position: 'absolute', bottom: 20, left: 20, right: 20 }}>
      {children}
    </div>
  </div>
)

export const Standard = () => (
  <Wrapper>
    <ReasoningMenu efforts={['default', 'none', 'medium', 'high'] as any} selected="medium" onSelect={() => {}} />
  </Wrapper>
)

export const Empty = () => (
  <Wrapper>
    <ReasoningMenu efforts={[]} onSelect={() => {}} />
  </Wrapper>
)
