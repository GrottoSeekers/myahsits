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
    const action = form.get('_action') as string;
    const category = form.get('category') as string;

    const validCategories = ['hero', 'about', 'gallery'];
    if (!validCategories.includes(category)) {
      return new Response(null, { status: 302, headers: { Location: '/owner/profile/edit?error=server' } });
    }

    const columnMap: Record<string, string> = {
      hero: 'hero_images_json',
      about: 'about_images_json',
      gallery: 'gallery_json',
    };
    const column = columnMap[category];

    const { data: profile } = await supabase
      .from('profiles')
      .select(`id, ${column}`)
      .eq('user_id', session.userId)
      .single();

    if (!profile) {
      return new Response(null, { status: 302, headers: { Location: '/owner/profile/create' } });
    }

    const images: any[] = Array.isArray(profile[column]) ? [...profile[column]] : [];
    const anchor = category === 'hero' ? 'home' : category === 'about' ? 'home' : 'gallery';

    if (action === 'upload') {
      const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
      if (files.length === 0) {
        return new Response(null, { status: 302, headers: { Location: `/owner/profile/edit?error=missing#${anchor}` } });
      }

      for (const file of files) {
        if (!photoFits(file)) {
          return new Response(null, { status: 302, headers: { Location: `/owner/profile/edit?error=file_too_large#${anchor}` } });
        }
      }

      const pos = (form.get('pos') as string)?.trim() || 'center';

      // Each photo's small copy comes as files_sm_<n> (n = its place in "files").
      const uploads = await Promise.all(files.map(async (file, i) => {
        try {
          return await storePhoto(file, newPhotoPath(session.userId, `${category}-${i}`, file), formFile(form.get(`files_sm_${i}`)));
        } catch { return null; }
      }));

      const failed = uploads.some(u => u === null);
      if (failed) {
        return new Response(null, { status: 302, headers: { Location: `/owner/profile/edit?error=upload&detail=Some+files+failed#${anchor}` } });
      }

      for (const url of uploads) {
        if (category === 'hero') {
          images.push({ src: url, pos });
        } else {
          images.push({ src: url, alt: '' });
        }
      }

      const { error } = await supabase
        .from('profiles')
        .update({ [column]: images })
        .eq('id', profile.id);

      if (error) {
        return new Response(null, { status: 302, headers: { Location: `/owner/profile/edit?error=server#${anchor}` } });
      }

      return new Response(null, { status: 302, headers: { Location: `/owner/profile/edit?saved=${category}#${anchor}` } });
    }

    if (action === 'delete') {
      const index = parseInt(form.get('index') as string, 10);
      if (isNaN(index) || index < 0 || index >= images.length) {
        return new Response(null, { status: 302, headers: { Location: `/owner/profile/edit?error=server#${anchor}` } });
      }

      const removed = images[index];
      if (removed?.src) await removePhotos([removed.src]);

      images.splice(index, 1);

      const { error } = await supabase
        .from('profiles')
        .update({ [column]: images })
        .eq('id', profile.id);

      if (error) {
        return new Response(null, { status: 302, headers: { Location: `/owner/profile/edit?error=server#${anchor}` } });
      }

      return new Response(null, { status: 302, headers: { Location: `/owner/profile/edit?saved=${category}#${anchor}` } });
    }

    return new Response(null, { status: 302, headers: { Location: '/owner/profile/edit?error=server' } });
  } catch {
    return new Response(null, { status: 302, headers: { Location: '/owner/profile/edit?error=server' } });
  }
};
