import { LightningElement, api } from "lwc";
export default class List extends LightningElement {
    rows = [];
    heading = "Rows";
    handlePick() {}
    @api caption;
}
