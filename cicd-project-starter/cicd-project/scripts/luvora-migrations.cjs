const developmentBaseline = [
  'db_Schema_Change_log/01_StartupSchema/Luvora_Supabase_Fresh_Database.sql',
  'db_Schema_Change_log/03_profile_actions_table/001_profile_browse_actions.sql',
  'db_Schema_Change_log/04_connections/001_connections.sql',
  'db_Schema_Change_log/05_personality/001_personality_assessments.sql',
  'db_Schema_Change_log/06_compatibility/001_compatibility_assessments.sql',
  'db_Schema_Change_log/06_compatibility/002_compatibility_candidates.sql',
  'db_Schema_Change_log/06_compatibility/003_profile_onboarding_completion.sql',
];

const discoveryUpgrade = [
  'db_Schema_Change_log/05_compatibility/001_structured_compatibility.sql',
  'db_Schema_Change_log/05_compatibility/002_compatibility_filters.sql',
  'db_Schema_Change_log/05_compatibility/003_compatibility_explanations.sql',
  'db_Schema_Change_log/06_profile_learning/001_profile_learning.sql',
  'db_Schema_Change_log/06_profile_learning/002_profile_learning_ranking.sql',
  'db_Schema_Change_log/07_profile_setup/001_interest_catalog.sql',
  'db_Schema_Change_log/08_dev_discovery/001_face_verification_override.sql',
  'db_Schema_Change_log/09_questionnaire_learning/001_for_you_questionnaire.sql',
  'db_Schema_Change_log/10_discovery_feedback/001_interest_feedback.sql',
  'db_Schema_Change_log/10_discovery_feedback/002_recommendation_views.sql',
  'db_Schema_Change_log/11_matching_preferences/001_saved_preference_ranking.sql',
  'db_Schema_Change_log/12_mbti_comparison/001_mbti_similarity.sql',
];

const chatUpgrade = [
  'db_Schema_Change_log/05_chat/001_chat.sql',
  'db_Schema_Change_log/05_chat/002_chat_photos.sql',
  'db_Schema_Change_log/05_chat/003_chat_email.sql',
  'db_Schema_Change_log/06_notifications/001_notifications.sql',
];

module.exports = { developmentBaseline, discoveryUpgrade, chatUpgrade };
