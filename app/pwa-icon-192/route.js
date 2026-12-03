import {ImageResponse} from 'next/og';
export const runtime='edge';
export function GET(){return new ImageResponse(<div style={{width:'100%',height:'100%',display:'flex',alignItems:'center',justifyContent:'center',background:'#222222',color:'white',fontSize:75,fontWeight:700}}><span>C</span><span style={{color:'#f97316'}}>F</span></div>,{width:192,height:192,headers:{'Cache-Control':'public, max-age=86400'}});}
