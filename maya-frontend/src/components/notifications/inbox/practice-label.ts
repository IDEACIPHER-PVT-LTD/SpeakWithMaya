import { isRoadmapOrIntroTopic, type ActiveConversationState } from '@/services/store/active-conversation-store';

/** The hero's own main-button label: "Resume Practice" for a conversation it would resume, else "Start Talking". */
export function practiceLabel(conv: ActiveConversationState | null): 'Resume Practice' | 'Start Talking' {
  if (!conv) return 'Start Talking';
  const roadmap = isRoadmapOrIntroTopic(conv.topic, conv.scenarioTitle, conv.scenarioId, (conv as any).roadmapLevelId, conv.summary);
  return roadmap ? 'Start Talking' : 'Resume Practice';
}
