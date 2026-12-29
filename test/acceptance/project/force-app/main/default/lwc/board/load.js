import title from "@salesforce/apex/BoardController.title";


export function load(id) {
  return title({ id });
}
