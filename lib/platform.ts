// "Instagram Followers | Fast" -> "Instagram". Used to group services by social platform.
export function platformOf(category: string) {
  const first = category.trim().split(/[\s\-–—|:]+/)[0].replace(/[^A-Za-z0-9]/g, '');
  return first || 'Other';
}
