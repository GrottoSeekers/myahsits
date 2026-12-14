export const prerender = false;

import type { APIRoute } from 'astro';
import { getSession } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { formFile, newPhotoPath, photoFits, removePhotos, storePhoto } from '../../../lib/photo-store';

export const POST: APIRoute = async ({ request }) => {
  try {
    const session = await getSession(request);
    if (!session) return new Response(null, { status: 302, headers: { Location: '/login' } });

    const form = await request.formData();
    const name           = (form.get('name') as string | null)?.trim() ?? '';
    const tagline        = (form.get('tagline') as string | null)?.trim() || null;
    const badge_text     = (form.get('badge_text') as string | null)?.trim() || null;
    const bio            = (form.get('bio') as string | null)?.trim() || null;
    const location       = (form.get('location') as string | null)?.trim() || null;
    const looking_for    = (form.get('looking_for') as string | null)?.trim() || null;
    const contact_email  = (form.get('contact_email') as string | null)?.trim() || null;
    const whatsapp_number = (form.get('whatsapp_number') as string | null)?.trim() || null;

    if (!name) {
      return new Response(null, { status: 302, headers: { Location: '/owner/profile/edit?error=missing#details' } });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, slug, profile_pic')
      .eq('user_id', session.userId)
      .single();

    if (!profile) {
      return new Response(null, { status: 302, headers: { Location: '/owner/profile/create' } });
    }

    let profilePicUrl: string | undefined = undefined;

    // A new file name each time (never overwritten), so it can be cached for a year.
    const file = formFile(form.get('profile_pic'));
    if (file) {
      if (!photoFits(file)) {
        return new Response(null, { status: 302, headers: { Location: '/owner/profile/edit?error=file_too_large#details' } });
      }
      try {
        profilePicUrl = await storePhoto(file, newPhotoPath(session.userId, 'profile', file), formFile(form.get('profile_pic_sm')));
      } catch {}
    }

    const amenities = form.getAll('amenities') as string[];

    const updates: Record<string, any> = {
      name, tagline, badge_text, bio, location, looking_for,
      contact_email, whatsapp_number, amenities_json: amenities,
    };
    if (profilePicUrl !== undefined) updates.profile_pic = profilePicUrl;

    const { error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', profile.id);

    if (error) {
      return new Response(null, { status: 302, headers: { Location: '/owner/profile/edit?error=server#details' } });
    }

    // The old picture is no longer used: delete it if it was in this member's folder.
    const old = (profile as any).profile_pic as string | null;
    if (profilePicUrl && old && old !== profilePicUrl && old.includes(`/profile-pics/${session.userId}/`)) {
      await removePhotos([old]);
    }

    return new Response(null, { status: 302, headers: { Location: '/owner/profile/edit?saved=details#details' } });
  } catch {
    return new Response(null, { status: 302, headers: { Location: '/owner/profile/edit?error=server#details' } });
  }
};
