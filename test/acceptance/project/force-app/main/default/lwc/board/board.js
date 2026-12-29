import { LightningElement, wire } from "lwc";
import title from "@salesforce/apex/BoardController.title";

export default class Board extends LightningElement {
    @wire(title, { id: "1" }) heading;
    show() {
        return this.heading.data;
    }
}
