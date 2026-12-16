import Intents
import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    let content = request.content
    guard
      let body = content.userInfo["body"] as? [String: Any],
      let environment = body["environmentId"] as? String, !environment.isEmpty,
      let thread = body["threadId"] as? String, !thread.isEmpty,
      let avatar = body["leadAvatar"] as? NSNumber,
      CFGetTypeID(avatar) != CFBooleanGetTypeID(),
      let index = avatar as? Int, (0..<24).contains(index),
      let url = Bundle.main.url(forResource: "lead-\(index)", withExtension: "png"),
      let data = try? Data(contentsOf: url), !data.isEmpty,
      !content.title.isEmpty
    else {
      contentHandler(content)
      return
    }

    let conversation = "\(environment)/\(thread)"
    let sender = INPerson(
      personHandle: INPersonHandle(value: conversation, type: .unknown),
      nameComponents: nil,
      displayName: content.title,
      image: INImage(imageData: data),
      contactIdentifier: nil,
      customIdentifier: nil
    )
    let intent = INSendMessageIntent(
      recipients: nil,
      outgoingMessageType: .outgoingMessageText,
      content: content.body,
      speakableGroupName: nil,
      conversationIdentifier: conversation,
      serviceName: nil,
      sender: sender,
      attachments: nil
    )
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .incoming
    // If donation times out, iOS delivers the original alert automatically.
    interaction.donate { error in
      guard error == nil, let updated = try? content.updating(from: intent) else {
        contentHandler(content)
        return
      }
      contentHandler(updated)
    }
  }
}
