import { PermissionsMenu } from '@muses/desktop'

const Wrapper = ({ children }: { children: any }) => (
  <div style={{ position: 'relative', width: 260, height: 260 }}>
    <div style={{ position: 'absolute', bottom: 20, left: 20, right: 20 }}>
      {children}
    </div>
  </div>
)

export const Standard = () => (
  <Wrapper>
    <PermissionsMenu align="left" />
  </Wrapper>
)

export const AlignRight = () => (
  <Wrapper>
    <PermissionsMenu align="right" />
  </Wrapper>
)
