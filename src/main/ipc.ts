import { operations } from '../shared/contracts'

export function trustedRequest(
  event: { sender: object; senderFrame: object | null },
  owner: { mainFrame: { url: string } },
  page: string,
  operation: string
) {
  return (
    event.sender === owner &&
    event.senderFrame === owner.mainFrame &&
    owner.mainFrame.url === page &&
    operations.some((key) => key === operation)
  )
}
