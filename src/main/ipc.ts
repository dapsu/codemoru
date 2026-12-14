import { operations } from '../shared/contracts'

export function trustedFrame(
  event: { sender: object; senderFrame: object | null },
  owner: { mainFrame: { url: string } },
  page: string
) {
  return event.sender === owner && event.senderFrame === owner.mainFrame && owner.mainFrame.url === page
}

export function trustedRequest(
  event: Parameters<typeof trustedFrame>[0],
  owner: Parameters<typeof trustedFrame>[1],
  page: string,
  operation: string
) {
  return trustedFrame(event, owner, page) && operations.some((key) => key === operation)
}
