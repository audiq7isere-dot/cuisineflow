export const dynamic='force-dynamic';
export function GET(){const key=process.env.VAPID_PUBLIC_KEY||'';return Response.json({key},{status:key?200:503,headers:{'Cache-Control':'no-store'}});}
