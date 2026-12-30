/* global AR */
export const DICTIONARY = 'ARUCO_MIP_36h12';
const dictionary = new AR.Dictionary(DICTIONARY);
export const markerSvg = id => dictionary.generateSVG(id);
