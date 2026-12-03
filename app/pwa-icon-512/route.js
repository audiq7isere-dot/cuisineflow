import {ImageResponse} from 'next/og';
export const runtime='edge';
export function GET(){return new ImageResponse(<div style={{width:'100%',height:'100%',display:'flex',alignItems:'center',justifyContent:'center',background:'#222222',color:'white',fontSize:200,fontWeight:700}}><span>C</span><span style={{color:'#f97316'}}>F</span></div>,{width:512,height:512,headers:{'Cache-Control':'public, max-age=86400'}});}
