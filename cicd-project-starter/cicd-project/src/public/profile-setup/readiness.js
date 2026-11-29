window.LuvoraProfileReadiness = (profile) => {
  if (!profile.onboarding_complete) {
    if (!profile.display_name?.trim() || !profile.birthday || !profile.gender?.trim()) {
      return {
        text: 'Add your profile basics to get ready for Discovery.',
        label: 'Complete profile basics',
        href: '/profile-setup/',
      };
    }
    if (!profile.has_primary_photo) {
      return {
        text: 'Add a primary photo to continue profile setup.',
        label: 'Continue profile setup',
        href: '/profile-setup/',
      };
    }
    if (!profile.compatibility_complete) {
      return {
        text: 'Finish the 15 compatibility questions to complete your profile setup.',
        label: 'Continue compatibility questions',
        href: '/compatibility/',
      };
    }
    return { text: 'Your profile setup is incomplete.' };
  }
  if (!profile.is_discoverable) {
    return {
      text: 'Your profile is private. Turn on visibility when you’re ready to appear in Discovery.',
      label: 'Manage Discovery visibility',
      href: '/auth/settings.html#privacy-heading',
    };
  }
  if (profile.verification_required !== false && profile.verification_status !== 'approved') {
    return {
      text:
        profile.verification_status === 'pending'
          ? 'Your face verification is under review. You can appear in Discovery after approval.'
          : 'Discovery requires approved face verification before your profile can appear.',
    };
  }
  return null;
};
