import { ModelMenu } from '@muses/desktop'

const Wrapper = ({ children }: { children: any }) => (
  <div style={{ position: 'relative', width: 280, height: 280 }}>
    <div style={{ position: 'absolute', bottom: 20, left: 20, right: 20 }}>
      {children}
    </div>
  </div>
)

const models = [
  { key: 'anthropic:claude-3-5-sonnet', provider: { label: 'Anthropic' }, model: { name: 'Claude 3.5 Sonnet', slug: 'claude-3-5-sonnet' } },
  { key: 'openai:gpt-4o', provider: { label: 'OpenAI' }, model: { name: 'GPT-4o', slug: 'gpt-4o' } }
] as any

export const Standard = () => (
  <Wrapper>
    <ModelMenu models={models} selectedKey="anthropic:claude-3-5-sonnet" defaultKey="anthropic:claude-3-5-sonnet" onSelect={() => {}} />
  </Wrapper>
)

export const Empty = () => (
  <Wrapper>
    <ModelMenu models={[]} onSelect={() => {}} />
  </Wrapper>
)
