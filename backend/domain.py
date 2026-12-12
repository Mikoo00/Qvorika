from . import account_rules as account
from . import ai_rules as ai
from . import form_rules as form

OPERATIONS = {
    "normalize": form.normalize, "validatePublication": form.validate_publication, "demoForm": form.demo_form,
    "reception": form.reception, "publicQuestions": form.views_for, "publicView": form.public_view,
    "accessMode": form.access_mode, "resultVisibility": form.result_visibility, "anonymity": form.anonymity,
    "submittedResult": form.submitted_result, "catalogItem": form.catalog_item, "grade": form.grade,
    "formatStats": form.format_stats, "manualGrade": form.manual_grade, "timerSubmission": form.timer_submission,
    "verifyDraftVersion": form.verify_draft_version, "readDraftVersion": form.read_draft_version,
    "requireInviteCode": form.require_invite_code, "participantNames": form.participant_names,
    "takeMetadata": form.take_metadata, "lockedMetadata": form.locked_metadata,
    "feedbackMessage": form.feedback_message, "mayDeleteForm": form.may_delete_form, "pollSchedule": form.poll_schedule,
    "accountDataExport": account.account_data_export, "readPrivacySettings": account.privacy_settings,
    "registrationConsent": account.registration_consent, "requireNewPassword": account.new_password,
    "aiBrief": ai.brief, "aiAvailability": ai.availability, "generate": ai.generate,
}
