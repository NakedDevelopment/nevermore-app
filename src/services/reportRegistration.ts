import { logCompleteRegistration } from './meta.service';
import { deviceRegistrationLog } from './registrationLogDevice';
import {
  decideRegistrationEvent,
  registrationMethodFor,
  type RegistrationKind,
} from './registrationEvent';

export async function reportRegistration(input: {
  kind: RegistrationKind;
  invitationLinkPending: boolean;
  typedInvitationPending?: boolean;
  userId: string;
  profileExisted: boolean;
}): Promise<void> {
  try {
    const alreadyLogged = await deviceRegistrationLog.has(input.userId);
    const method = registrationMethodFor({
      kind: input.kind,
      invitationLinkPending: input.invitationLinkPending,
      typedInvitationPending: input.typedInvitationPending,
    });
    const decision = decideRegistrationEvent(method, {
      userId: input.userId,
      profileExisted: input.profileExisted,
      alreadyLogged,
    });
    if (!decision.log) return;
    try {
      await deviceRegistrationLog.add(input.userId);
    } catch (error) {
      console.warn('[Meta] Failed to remember registration.', error);
    }
    logCompleteRegistration(decision.method);
  } catch (error) {
    console.warn('[Meta] Failed to record registration.', error);
  }
}
