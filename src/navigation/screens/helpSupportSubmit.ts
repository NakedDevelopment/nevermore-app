import type { SupportReason } from '../../services/support.service';
import { SUPPORT_MESSAGE_MAX_CHARACTERS } from '../../services/supportLimits';

export const HELP_SUPPORT_MAX_CHARACTERS = SUPPORT_MESSAGE_MAX_CHARACTERS;

export const HELP_SUPPORT_REASONS = [
  'Technical Issue/Bug',
  'Feedback',
  'Feature Request',
  'Inappropriate Content',
  'Other',
] as const;

export const HELP_SUPPORT_REASON_MAP: Record<string, SupportReason> = {
  'Technical Issue/Bug': 'bug-issue',
  Feedback: 'feedback',
  'Feature Request': 'feature-request',
  'Inappropriate Content': 'inappropriate-content',
  Other: 'other',
};

const THANK_YOU = 'Your message has been sent. We will respond within 3-5 business days.';

export interface HelpSupportAlert {
  title: string;
  message: string;
  goBack?: boolean;
}

export interface HelpSupportSendResult {
  alert: HelpSupportAlert;
  /** The typed text. A failed save returns it unchanged. */
  message: string;
}

export async function sendHelpSupportMessage(options: {
  selectedReason: string;
  message: string;
  userProfileId?: string;
  createSupportTicket: (params: {
    message: string;
    reason: SupportReason;
    userProfileId?: string;
  }) => Promise<unknown>;
}): Promise<HelpSupportSendResult> {
  const draft = options.message;

  if (!options.selectedReason) {
    return {
      alert: { title: 'Error', message: 'Please select a reason.' },
      message: draft,
    };
  }

  if (draft.trim().length === 0) {
    return {
      alert: { title: 'Error', message: 'Please provide a description of your issue.' },
      message: draft,
    };
  }

  if (draft.trim().length > HELP_SUPPORT_MAX_CHARACTERS) {
    return {
      alert: { title: 'Error', message: 'Message must be 2,000 characters or fewer.' },
      message: draft,
    };
  }

  try {
    await options.createSupportTicket({
      message: draft.trim(),
      reason: HELP_SUPPORT_REASON_MAP[options.selectedReason] || 'other',
      userProfileId: options.userProfileId,
    });
  } catch (error: unknown) {
    const text = error instanceof Error && error.message
      ? error.message
      : 'Failed to send your message. Please try again.';
    return {
      alert: { title: 'Error', message: text },
      message: draft,
    };
  }

  return {
    alert: {
      title: 'Thank You',
      message: THANK_YOU,
      goBack: true,
    },
    message: draft,
  };
}
